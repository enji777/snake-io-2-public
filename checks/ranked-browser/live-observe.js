(() => {
  // Read an independent clone of the actual same-origin SSE response or
  // observe native EventSource. This fixture neither sends nor edits input.
  const path = '/ranked/live', q = window.rankedLiveWitness = {events: [], failures: 0, touch: 0, keyboard: 0};
  document.addEventListener('pointerdown', e => {
    if (e.isTrusted && e.pointerType === 'touch' && e.target.id === 'ranked-canvas') q.touch++;
  }, true);
  document.addEventListener('keydown', e => {
    if (e.isTrusted && e.key === 'ArrowUp' && e.target.id === 'ranked-canvas') q.keyboard++;
  }, true);
  const remember = (kind, raw) => {
    try {
      q.events.push({kind, value:JSON.parse(raw)});
      if (q.events.length > 200) q.events.shift();
    } catch { q.failures++; }
  };
  const decodeRecord = record => {
    const lines = record.split('\n'), event = lines.find(line => line.startsWith('event:'));
    const data = lines.filter(line => line.startsWith('data:')).map(line => line.slice(5).replace(/^ /,'')).join('\n');
    if (data) remember(event ? event.slice(6).trim() : 'message', data);
  };
  const browserFetch = window.fetch;
  window.fetch = async (...args) => {
    const value = await browserFetch(...args);
    const target = new URL(args[0]?.url ?? args[0], window.location.href);
    if (target.origin !== window.location.origin || target.pathname !== path ||
        !value.ok || !value.headers.get('Content-Type')?.includes('text/event-stream')) return value;
    const body = value.clone().body;
    if (!body) return value;
    const reader = body.getReader(), decoder = new TextDecoder();
    void (async () => {
      let chunk = '';
      for (;;) {
        const {value,done} = await reader.read();
        if (done) return;
        chunk += decoder.decode(value,{stream:true});
        let separator;
        while ((separator = chunk.search(/\r?\n\r?\n/)) >= 0) {
          const length = chunk[separator] === '\r' ? 4 : 2;
          decodeRecord(chunk.slice(0,separator).replaceAll('\r\n','\n'));
          chunk = chunk.slice(separator+length);
        }
        if (chunk.length > 262144) throw new Error('test observer limit');
      }
    })().catch(error => {
      // Aborting a native stream during tab close/terminal is normal.
      if (error?.name !== 'AbortError' && error?.message !== 'BodyStreamBuffer was aborted')
        q.failures++;
    }).finally(() => { reader.releaseLock(); });
    return value;
  };
  if (typeof EventSource === 'function') {
    const Native = EventSource;
    window.EventSource = class extends Native {
      constructor(url,options) {
        super(url,options);
        const target = new URL(url, window.location.href);
        if (target.origin===window.location.origin&&target.pathname===path)
          for (const kind of ['state','message','snapshot','final'])
            this.addEventListener(kind,e => remember(kind,e.data));
      }
    };
  }
})();
