import brandMark from './assets/brand-mark.webp'

export function Brand() {
  return <span className="lt-brand"><img src={brandMark} alt="" width={40} height={40} /><span>LiveTa</span></span>
}

/** Time-of-day sky shared by the dialogue pages. Colors come from `[data-daypart]` in dialogue.css. */
export function DialogueSky() {
  return <div className="lt-dlg-sky" aria-hidden="true">
    <span className="lt-dlg-mist" />
    <span className="lt-dlg-stars" />
    <span className="lt-dlg-grain" />
  </div>
}
