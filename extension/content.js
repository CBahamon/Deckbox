// Runs inside music.youtube.com. Every 1.5 s: read the queue and your saved playlists from the page, send them to
// Deckbox (through background.js) and run what Deckbox asks for: play song N of the queue, or play a playlist.
// It only reads the page and clicks what you could click yourself; nothing leaves this PC.
;(() => {
  const EVERY_MS = 1500
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const text = (el) => (el?.getAttribute?.('title') || el?.textContent || '').replace(/\s+/g, ' ').trim()
  const first = (root, selectors) => {
    for (const s of selectors) {
      const el = root?.querySelector(s)
      if (el) return el
    }
    return null
  }
  /** A thumbnail URL small enough for a list on the phone. */
  const imgOf = (el) => {
    const src = el?.querySelector('img[src^="http"]')?.src
    if (!src) return null
    return src
      .replace(/\/(hq|sd|maxres)default\.jpg.*$/, '/default.jpg') // i.ytimg.com: 120x90
      .replace(/=w\d+-h\d+[^&?]*/, '=w120-h120-l90-rj') // lh3.googleusercontent.com
  }
  /** Click like a mouse does: YouTube's buttons listen to the whole pointer sequence, not just "click". */
  function press(el) {
    const r = el.getBoundingClientRect()
    const at = { bubbles: true, cancelable: true, composed: true, view: window, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 }
    el.dispatchEvent(new PointerEvent('pointerdown', at))
    el.dispatchEvent(new MouseEvent('mousedown', at))
    el.dispatchEvent(new PointerEvent('pointerup', at))
    el.dispatchEvent(new MouseEvent('mouseup', at))
    el.dispatchEvent(new MouseEvent('click', at))
  }
  async function until(check, ms = 6000) {
    for (let t = 0; t < ms; t += 150) {
      const v = check()
      if (v) return v
      await sleep(150)
    }
    return null
  }

  // ---- the queue ("Up next" / "A continuación") ----------------------------------------------------
  const QUEUE_ITEM = 'ytmusic-player-queue-item'
  function queueItems() {
    // the visible queue, not the copies YouTube keeps for drag and drop
    for (const l of document.querySelectorAll('ytmusic-player-queue #contents, ytmusic-player-queue')) {
      const items = [...l.querySelectorAll(QUEUE_ITEM)]
      if (items.length) return items
    }
    return [...document.querySelectorAll(QUEUE_ITEM)]
  }
  const isCurrent = (el) => el.hasAttribute('selected') || /playing|paused/.test(el.getAttribute('play-button-state') ?? '')
  function readQueue() {
    return queueItems()
      .slice(0, 200)
      .map((el) => ({
        t: text(first(el, ['.song-title', '#song-title', 'yt-formatted-string.title'])),
        a: text(first(el, ['.byline', '#byline', '[class*="byline"]'])),
        img: imgOf(el),
        cur: isCurrent(el),
      }))
      .filter((s) => s.t)
  }
  async function playQueue(index) {
    const el = queueItems()[index]
    if (!el) return false
    // the play button on the song's thumbnail; then fallbacks, checking each time whether the song changed
    const targets = [
      el.querySelector('ytmusic-item-thumbnail-overlay-renderer ytmusic-play-button-renderer'),
      el.querySelector('ytmusic-play-button-renderer'),
      el.querySelector('ytmusic-item-thumbnail-overlay-renderer'),
      el.querySelector('.song-info'),
    ].filter(Boolean)
    for (const t of targets) {
      press(t)
      if (await until(() => isCurrent(el), 1200)) return true
    }
    return false
  }

  // ---- your saved playlists (the library list in the side menu) -----------------------------------
  function playlistLinks() {
    return [...document.querySelectorAll('ytmusic-guide-entry-renderer a[href*="playlist?list="], a[href*="playlist?list="]')]
  }
  function readPlaylists() {
    const seen = new Map()
    for (const a of playlistLinks()) {
      const id = new URL(a.href, location.origin).searchParams.get('list')
      if (!id || seen.has(id)) continue
      const holder = a.closest('ytmusic-guide-entry-renderer, ytmusic-two-row-item-renderer, ytmusic-responsive-list-item-renderer') || a
      const name = text(first(holder, ['.title', '#title', 'yt-formatted-string'])) || text(a)
      if (name) seen.set(id, { id, n: name, img: imgOf(holder) })
    }
    return [...seen.values()].slice(0, 100)
  }

  const HEADER = 'ytmusic-responsive-header-renderer, ytmusic-detail-header-renderer, ytmusic-immersive-header-renderer, ytmusic-editable-playlist-detail-header-renderer'
  /** The playlist page's big "Play" button (not shuffle). */
  function headerPlay() {
    const header = document.querySelector(HEADER)
    if (!header) return null
    const named = [...header.querySelectorAll('button, yt-button-shape, a')].find((b) =>
      /^(reproducir|play)$/i.test((b.getAttribute('aria-label') || b.textContent || '').trim()),
    )
    return named || header.querySelector('ytmusic-play-button-renderer')
  }

  /** Open a playlist page inside the app (no page reload, so no "Leave app?"), without playing it. */
  async function openPlaylist(id) {
    if (!/^[\w-]+$/.test(id)) return false
    if (location.pathname === '/playlist' && new URLSearchParams(location.search).get('list') === id) return true
    const link = playlistLinks().find((a) => new URL(a.href, location.origin).searchParams.get('list') === id)
    if (link) {
      press(link.closest('tp-yt-paper-item') || link)
    } else {
      // not in the menu right now: let the app's own router go there
      history.pushState({}, '', `/playlist?list=${encodeURIComponent(id)}`)
      window.dispatchEvent(new PopStateEvent('popstate', { state: {} }))
    }
    return !!(await until(() => location.search.includes(id) && listRows().length, 8000))
  }

  // ---- the open playlist's songs, to choose where to start ---------------------------------------
  const LIST_ROW = 'ytmusic-responsive-list-item-renderer'
  function listRows() {
    if (location.pathname !== '/playlist') return []
    // the new two-column page: the header in one section list, the songs in the playlist shelf of the other
    const shelf = document.querySelector('ytmusic-playlist-shelf-renderer')
    if (shelf) return [...shelf.querySelectorAll(LIST_ROW)]
    const results = document.querySelector('ytmusic-two-column-browse-results-renderer #secondary, ytmusic-two-column-browse-results-renderer')
    return [...(results ?? document).querySelectorAll(LIST_ROW)]
  }
  const headerName = () => text(first(document.querySelector(HEADER), ['h1 .title', 'h1', '.title']))
  function readListView() {
    if (location.pathname !== '/playlist') return null
    const id = new URLSearchParams(location.search).get('list')
    const name = headerName()
    // right after a tap the address already says the new playlist while the page still shows the old one: wait
    // until the header has the name the side menu gives this playlist
    const expected = readPlaylists().find((p) => p.id === id)?.n
    if (expected && name && expected !== name) return null
    const tracks = listRows()
      .slice(0, 150)
      .map((el) => ({
        t: text(first(el, ['.title-column .title', '.title', 'yt-formatted-string a'])),
        a: text(first(el, ['.secondary-flex-columns yt-formatted-string', '.secondary-flex-columns'])),
        img: imgOf(el),
      }))
      .filter((s) => s.t)
    return { id, name, tracks }
  }
  /** Play the open playlist starting at song n (its own play button, like a mouse click). */
  async function playListTrack(index) {
    const el = listRows()[index]
    if (!el) return false
    const title = text(first(el, ['.title-column .title', '.title']))
    const nowPlaying = () => text(document.querySelector('ytmusic-player-bar .title'))
    const targets = [
      el.querySelector('ytmusic-item-thumbnail-overlay-renderer ytmusic-play-button-renderer'),
      el.querySelector('ytmusic-play-button-renderer'),
      el.querySelector('ytmusic-item-thumbnail-overlay-renderer'),
    ].filter(Boolean)
    for (const t of targets) {
      press(t)
      if (await until(() => nowPlaying() === title, 2500)) return true
    }
    return false
  }
  /** "Play all" on the open playlist page. */
  async function playListAll() {
    const play = await until(headerPlay, 4000)
    if (play) press(play)
    return !!play
  }

  // ---- diagnostics: what the page looks like (so Deckbox's code can follow YouTube's changes) -------
  function diagnose() {
    const count = (s) => document.querySelectorAll(s).length
    const tags = new Map()
    for (const el of document.querySelectorAll('*')) {
      const t = el.tagName.toLowerCase()
      if (t.startsWith('ytmusic-')) tags.set(t, (tags.get(t) ?? 0) + 1)
    }
    const snip = (el) => (el ? el.outerHTML.replace(/<!--[^>]*-->/g, '').replace(/<svg[\s\S]*?<\/svg>/g, '<svg/>').replace(/\s+/g, ' ').slice(0, 4000) : null)
    return {
      url: location.pathname + location.search,
      queueItems: count(QUEUE_ITEM),
      playlistLinks: count('a[href*="playlist?list="]'),
      ytmusicTags: Object.fromEntries([...tags].sort((a, b) => b[1] - a[1]).slice(0, 60)),
      queueItemSample: snip(queueItems()[0]),
      headerSample: snip(document.querySelector(HEADER)),
      listRows: listRows().length,
      listRowSample: snip(listRows()[0]),
    }
  }

  // ---- the loop ---------------------------------------------------------------------------------------
  let wantDiag = true
  let busy = false
  async function run(commands) {
    if (busy) return
    busy = true
    try {
      for (const c of commands) {
        if (c.cmd === 'queue') await playQueue(Number(c.index))
        else if (c.cmd === 'open-playlist') await openPlaylist(String(c.id))
        else if (c.cmd === 'list-track') await playListTrack(Number(c.index))
        else if (c.cmd === 'list-play') await playListAll()
        else if (c.cmd === 'diag') wantDiag = !!c.on
      }
    } finally {
      busy = false
    }
  }
  function tick() {
    const state = { at: Date.now(), queue: readQueue(), playlists: readPlaylists(), list: readListView() }
    if (wantDiag) state.diag = diagnose()
    chrome.runtime.sendMessage({ type: 'state', state }, (out) => {
      if (chrome.runtime.lastError || !out?.commands?.length) return
      run(out.commands)
    })
  }
  setInterval(tick, EVERY_MS)
  tick()
})()
