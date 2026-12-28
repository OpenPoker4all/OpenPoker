import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  CHAT_MAX_CHARS, chatCounter, chatLineClass, linesForView, senderRole, typedByPlayer,
  type ChatLine, type ChatView, type ReactionId, type SenderRole,
} from '../../lib/tableChat';
import { useTableChat, type TableChatStore } from '../../lib/useTableChat';
import { ReactionArt, ReactionPicker } from './ReactionPicker';
import { SessionHands } from './SessionHands';

type Props = {
  store: TableChatStore;
  selfId: number | null;
  /** Observers read chat but cannot write (OpenPlayers default until capture C0). */
  readOnly: boolean;
  bettingActive: boolean;
  onBetPresets: () => void;
  onSend: (text: string) => void;
  onReact: (id: ReactionId) => void;
  onMute: (line: ChatLine) => void;
  onReport: (line: ChatLine) => void;
  tableId: string;
  handOnTable: number | null;
  formatChips: (amount: number) => string;
};

const PIN_SLACK_PX = 24;
const COUNTER_WARN_AT = 10;

type LineProps = {
  line: ChatLine;
  role: SenderRole;
  active: boolean;
  onToggle: (id: string) => void;
  onMute: (line: ChatLine) => void;
  onReport: (line: ChatLine) => void;
};

function ChatLogLine({ line, role, active, onToggle, onMute, onReport }: LineProps) {
  const canModerate = role === 'other';
  const translate = typedByPlayer(line) ? 'no' : undefined;
  return (
    <li className={chatLineClass(line, active)}
      onClick={() => canModerate && onToggle(line.id)}>
      <span className={`tchat-nick tchat-${role}`} translate={translate}>{line.nick}</span>
      {line.kind === 'reaction' && line.reactionId
        ? <span className="tchat-text"><ReactionArt id={line.reactionId} label={line.text} size="inline" /></span>
        : <span className="tchat-text" translate={translate}>{line.text}</span>}
      {canModerate && (
        <span className="tchat-line-actions">
          <button type="button" onClick={(e) => { e.stopPropagation(); onMute(line); }}
            aria-label={`Mute ${line.nick}`}>Mute</button>
          <button type="button" onClick={(e) => { e.stopPropagation(); onReport(line); }}
            aria-label={`Report ${line.nick}`}>Report</button>
        </span>
      )}
    </li>
  );
}

/** Docked table chat: collapsed button with unread badge, 300 px panel, reaction picker. */
export const TableChat = memo(function TableChat({ store, selfId, readOnly, bettingActive, onBetPresets, onSend, onReact, onMute, onReport, tableId, handOnTable, formatChips }: Props) {
  const { lines, unread, open } = useTableChat(store);
  const [draft, setDraft] = useState('');
  const [keepExtended, setKeepExtended] = useState(() => localStorage.getItem('openpoker.keepTableToolsExtended') === '1');
  const [toolsOpen, setToolsOpen] = useState(false);
  const expanded = toolsOpen || keepExtended;
  const swipeStart = useRef<{x:number;y:number} | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  useEffect(() => {
    if (bettingActive) { setPickerOpen(false); store.close(); }
  }, [bettingActive, store]);
  const [activeLine, setActiveLine] = useState<string | null>(null);
  // Panel-local so switching never re-renders the table. All shows bets and winnings with the chat.
  const [view, setView] = useState<ChatView>('all');
  const [showHands, setShowHands] = useState(false);
  const shown = useMemo(() => linesForView(lines, view), [lines, view]);
  const logRef = useRef<HTMLOListElement>(null);
  const pinned = useRef(true);

  // Stay at the bottom only while the reader is there; otherwise keep their scroll position.
  useLayoutEffect(() => {
    const el = logRef.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [shown, open, showHands]);

  const onScroll = () => {
    const el = logRef.current;
    if (el) pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < PIN_SLACK_PX;
  };

  const closePicker = useCallback(() => setPickerOpen(false), []);
  const setDrawerOpen = (next: boolean) => {
    if (!next && keepExtended) return;
    setToolsOpen(next);
    if (!next) { setPickerOpen(false); store.close(); }
  };
  const toggleLine = useCallback((id: string) => setActiveLine((cur) => (cur === id ? null : id)), []);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text || readOnly) return;
    onSend(text);
    setDraft('');
    pinned.current = true;
  };

  const counter = chatCounter(draft);
  const unreadLabel = unread > 99 ? '99+' : String(unread);

  return (
    <div className={`tchat-dock${open ? ' open' : ''}${expanded ? ' tools-open' : ''}${keepExtended ? ' tools-pinned' : ''}${bettingActive ? ' betting-active' : ''}`}>
      <button type="button" className="tchat-swipe-handle" aria-label="Table tools menu"
        aria-expanded={expanded} onClick={e => { if (e.detail === 0) setDrawerOpen(!expanded); }}
        onPointerDown={e => { swipeStart.current = {x:e.clientX,y:e.clientY};e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerCancel={() => {swipeStart.current=null;}}
        onPointerUp={e => {
          const start = swipeStart.current;
          swipeStart.current = null;
          if (!start) return;
          const dx = Math.abs(start.x - e.clientX);
          const dy = start.y - e.clientY;
          if (Math.abs(dy) > 35 && dx < 60) {
            setDrawerOpen(dy > 0);
            e.preventDefault();
          } else if (Math.abs(dy) < 15 && dx < 15) setDrawerOpen(!expanded);
        }}>
        <span className="tchat-grip" aria-hidden="true" /><span>Table tools</span><span aria-hidden="true">{expanded ? '⌄' : '⌃'}</span>
      </button>
      {expanded && <button type="button" className="tchat-keep" aria-pressed={keepExtended}
        onClick={() => { const next = !keepExtended; setKeepExtended(next); setToolsOpen(true); try { localStorage.setItem('openpoker.keepTableToolsExtended', String(Number(next))); } catch { /* Keep the choice for this session. */ } }}>
        {keepExtended ? '✓ Keep extended' : 'Keep extended'}
      </button>}
      {open && (
        <section className="tchat-panel" aria-label="Table chat">
          <header className="tchat-head">
            <span className="tchat-tabs" role="tablist" aria-label="Chat view">
              <button type="button" role="tab" aria-selected={!showHands && view === 'all'}
                className={'tchat-tab' + (!showHands && view === 'all' ? ' active' : '')}
                title="Chat, bets and winnings"
                onClick={() => { setShowHands(false); setView('all'); pinned.current = true; }}>All</button>
              <button type="button" role="tab" aria-selected={!showHands && view === 'players'}
                className={'tchat-tab' + (!showHands && view === 'players' ? ' active' : '')}
                title="Only what players wrote"
                onClick={() => { setShowHands(false); setView('players'); pinned.current = true; }}>Players</button>
              {selfId !== null && <button type="button" role="tab" aria-selected={showHands}
                className={'tchat-tab' + (showHands ? ' active' : '')}
                title="Your hands and results in this session"
                onClick={() => setShowHands(true)}>My hands</button>}
            </span>
            <button type="button" className="tchat-close" onClick={store.close} aria-label="Close chat">✕</button>
          </header>
          {showHands ? <SessionHands tableId={tableId} handOnTable={handOnTable} format={formatChips} /> : <>
          <ol ref={logRef} className="tchat-log chat-log" onScroll={onScroll} aria-live="polite" aria-relevant="additions">
            {shown.map((line) => (
              <ChatLogLine key={line.id} line={line} role={senderRole(line, selfId)}
                active={activeLine === line.id} onToggle={toggleLine} onMute={onMute} onReport={onReport} />
            ))}
            {!shown.length && <li className="tchat-empty">{view === 'all' ? 'Nothing yet.' : 'No messages yet.'}</li>}
          </ol>
          <form className="tchat-form" onSubmit={submit}>
            <input value={draft} maxLength={CHAT_MAX_CHARS} disabled={readOnly}
              placeholder={readOnly ? 'Spectators can read chat only' : 'Type a message…'}
              aria-label="Chat message"
              onChange={(e) => setDraft(e.target.value)}
              // Enter sends the message; it must never reach the table's Enter-to-bet handler.
              onKeyDown={(e) => { if (e.key === 'Enter') e.nativeEvent.stopPropagation(); }} />
            {counter !== null && (
              <span className={'tchat-counter' + (counter <= COUNTER_WARN_AT ? ' warn' : '')} aria-live="polite">{counter}</span>
            )}
            <button type="submit" className="btn btn-ghost btn-sm" disabled={readOnly || !draft.trim()}>Send</button>
          </form>
          </>}
        </section>
      )}
      <div className="tchat-buttons">
        <button type="button" className="tchat-toggle" aria-label="Bet presets" data-tip="Bet presets"
          onClick={() => { setDrawerOpen(false); onBetPresets(); }}>
          <svg className="tchat-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M4 6h16M4 12h16M4 18h16" /><circle cx="9" cy="6" r="2" /><circle cx="15" cy="12" r="2" /><circle cx="9" cy="18" r="2" />
          </svg>
          <span className="tchat-tool-label">Bet presets</span>
        </button>
        <button type="button" className="tchat-toggle" aria-expanded={open} data-tip="Chat"
          aria-label={unread ? `Chat, ${unread} unread` : 'Chat'}
          onClick={open ? store.close : store.open}>
          <svg className="tchat-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.2 3.6c-.5.4-1.3.1-1.3-.6V16A2.5 2.5 0 0 1 4 13.5v-8Z" fill="currentColor" />
            <circle cx="8.5" cy="9.5" r="1.3" fill="#fbefcc" /><circle cx="12" cy="9.5" r="1.3" fill="#fbefcc" /><circle cx="15.5" cy="9.5" r="1.3" fill="#fbefcc" />
          </svg>
          <span className="tchat-tool-label">Chat</span>
          {unread > 0 && !open && <span className="tchat-badge" aria-hidden="true">{unreadLabel}</span>}
        </button>
        <span className="tchat-react-wrap">
          <button type="button" className="tchat-toggle" disabled={readOnly} aria-haspopup="menu" aria-expanded={pickerOpen}
            aria-label="Emoticons" data-tip={readOnly ? 'Spectators cannot react' : 'Reaction'}
            onClick={() => setPickerOpen((v) => !v)}>
            <svg className="tchat-icon" viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="12" r="9.5" fill="currentColor" />
              <circle cx="8.8" cy="10" r="1.4" fill="#fbefcc" /><circle cx="15.2" cy="10" r="1.4" fill="#fbefcc" />
              <path d="M7.6 13.6a4.8 4.8 0 0 0 8.8 0" fill="none" stroke="#fbefcc" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
            <span className="tchat-tool-label">Emoticons</span>
          </button>
          {pickerOpen && <ReactionPicker onPick={onReact} onClose={closePicker} />}
        </span>
      </div>
    </div>
  );
});
