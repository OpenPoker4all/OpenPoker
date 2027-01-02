import { activeReservation } from '../lib/buyIn';
import { finishStatus, recoveredChampion, replayedHand } from '../lib/tournamentRecovery';
import { CrownCelebration } from '../components/CrownCelebration';
import { SpinWheel } from '../components/SpinWheel';
import { SPIN_TURN_MS } from '../lib/spinWheel';
import { afterTableClose } from '../lib/tableReconnect';
import { BrowserSurface, PhoneMenuIcon, PhoneRail } from '../components/BrowserSurface';
import {BountyReveal,type BountyAward} from '../components/BountyReveal';
import {GoDealPanel} from '../components/GoDealPanel';
import { consumeSpinIntent, spinChips, spinTableChips } from '../lib/spinEntry';
import { EMERALD_RAIL_RATIO } from '../game/tableStage';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { SIGN_UP_ROUTE } from '../lib/entryRoute';
import { seatFlag } from '../lib/seatFlag';
import { useApp } from '../lib/store';
import { api, chips, getToken, hasAuthSession } from '../lib/api';
import { sound } from '../lib/sound';
import { PlayingCard } from '../components/Card';
import { FxEffect, type FxName } from '../components/FxEffect';
import { betLabel, betTarget, shownBets, betUnitOf, shortcutRoundUnit, enterBetRequest, readBetPrefs, type BetPrefs, BETTING_OPTIONS_KEY, withConfirmBets, readBettingOptions, readCardBack, readDealSpeed, readStackMode, readShowChatBubbles, readShowReactions, type StackMode } from '../lib/tablePrefs';
import { Avatar } from '../components/Avatar';
import { Icon } from '../components/TitleBar';
import { bestHand, showdownFocus, boardShowdownFocus, focusClass, describeHole } from '../game/eval';
import { betLimits, potOdds, sizingPresets, sliderTarget, type BetContext } from '../game/betting';
import { potChipLayout, shuffleFramePosition, shuffleScrubFrame, SHUFFLE_START_FRAME, SHUFFLE_END_FRAME } from '../game/potChips';
import { createSqueezePanel } from '../game/squeeze';
import { squeezePluginApi } from '../lib/squeeze-plugin-api';
import { runSchedule } from '../game/runItPacing';
import { boardAwards } from '../game/runItAwards';
import { keepPreAction, resolvePreAction, type PreAction } from '../game/preAction';
import { MUCK_AFTER_PAYOUT_MS, WIN_BANNER_MS, heroHoldsHand, heroWon, mucksAfterPayout, showdownComplete, showdownPlan } from '../game/showdown';
import { ALLIN_SPARKS } from '../game/allinFx';
import { readJoinWaitForBlinds, saveJoinWaitForBlinds } from '../game/tableOptions';
import { clearSeatedHere, markSeatedHere, openedFromLink, wasSeatedHere } from '../lib/seatSession';
import { rememberRecentTable } from '../lib/forYou';
import { turnUrgencyClass, timeBankOffered, chessClockLeftMs, clockLabel, squeezeShouldYield } from '../game/turnClock';
import { seatNick, isAllInStatus } from '../game/seatLabel';
import { autoTopUpAmount } from '../lib/autoTopUp';
import { DEFAULT_NOTE_COLOR, noteColorHex, noteColorTitle, normalizeLabels } from '../lib/noteColors';
import { NoteColorPicker } from '../components/NoteColorPicker';
import { OpponentHud } from '../components/OpponentHud';
import { HOTKEYS_ENABLED_KEY, HOTKEYS_KEY, HOTKEY_PREF_KEYS, comboFromEvent, readHotkeyPrefs, readHotkeys, resolveHotkey, showCardIndices, type HotkeyAction } from '../lib/hotkeys';
import { amountLabel, betInputUnit, fromInputValue, toInputValue } from '../lib/chipDisplay';
import { usePref } from '../lib/usePref';
import { saveSettings } from '../lib/settingsStore';
import { addChipsLimits, autoReduceOptions, chipControls, removeChipsLimits } from '../game/chipMoves';
import { LOOK_KEY, ROOM_BGS, ROOM_BG_LABELS, TABLE_THEMES, TABLE_THEME_LABELS, parseLookOverrides, resolveLook, withLookOverride, type LookOverride, type LookOverrides } from '../lib/tableLook';
import { APP_BUILD, APP_VERSION, buildLabel } from '../lib/version';
import { useWaitlist } from '../lib/waitlistState';
import { formatCountdown, queuePositionLabel } from '../lib/waitlist';
import { useOfferSeconds } from '../components/SeatOfferModal';
import { TableChat } from '../components/table/TableChat';
import { SeatReaction } from '../components/table/SeatReaction';
import { HeroEmote } from '../components/table/HeroEmote';
import { ReportPlayerModal } from '../components/table/ReportPlayerModal';
import { CashDropBanner } from '../components/table/CashDropBanner';
import { DailyLeaderboardRibbon } from '../components/table/DailyLeaderboardRibbon';
import { TournamentHud } from '../components/table/TournamentHud';
import { SeatBounty, type SeatKnockoutFx } from '../components/table/SeatBounty';
import { pkoSeatKnockout } from '../lib/seatBounty';
import { ChipRankMedal } from '../components/table/ChipRankMedal';
import { ReentryPrompt } from '../components/table/ReentryPrompt';
import { TourneyRebuyPrompt } from '../components/table/TourneyRebuyPrompt';
import { TourneyAddonPrompt } from '../components/table/TourneyAddonPrompt';
import { activeRebuyOffer, addonAnswerKey, rebuyClosedNotice, rebuyPeriodKey, shouldOfferAddon } from '../lib/tourney-reloads';
import { BreakCard } from '../components/table/BreakCard';
import { BreakLeaderboard } from '../components/table/BreakLeaderboard';
import { tableTitleLine } from '../lib/tableTitleLine';
import { MttTableControls } from '../components/table/MttTableControls';
import type { CashDropEvent } from '../lib/cashDrop';
import { useTableChatStore } from '../lib/useTableChat';
import type { ChatLine, ReactionId } from '../lib/tableChat';
import { sitOutClock, straddlePrompt, type StraddleAsk } from '../game/straddlePrompt';
import { runChoice, runsLabel, runsShort, type RunAsk } from '../game/runChoice';
import { further, inward, seatLayout, phoneBlindSpot, runCardHeight, type Spot } from '../game/tableStage';
import { placeShownCards } from '../game/placeShownCards';
import { placeDealerButton } from '../game/placeDealerButton';
import { clearMarkers, placeMarkers } from '../game/placeMarkers';
import { placeRunBoards } from '../game/placeRunBoards';
import { TableOptionsSheet } from '../components/table/TableOptionsSheet';
import { BotMoves } from '../components/table/BotMoves';
import type { BotNote } from '../lib/botNotes';
import { WindowControls } from '../components/WindowControls';
import { arrangeTables, canArrangeTables, desktopWindow, openedByAnotherWindow, reportTableTurn } from '../lib/desktopWindow';
import { useHoldTips } from '../lib/holdTips';
import { SeatDock } from '../components/table/SeatDock';
import { dockItems, seatStatusArt, type DockKey } from '../game/tableArt';
import { useTableStage } from '../components/table/useTableStage';
import { BAD_BEAT_BANNER_MS, badBeatRows, type BadBeatHit } from '../game/badBeat';
import { TB_CARD_SECONDS } from '../game/timeBankRules';
import { canMarkShowAtEnd, canShowHand, showOptions, toggleShowMark } from '../game/showOptions';
import { COLLECT_EASING, COLLECT_MS, collectedWagers } from '../game/chipCollect';
import { vpipOf, withPlayedVpip } from '../game/seatVpip';
import { waitsForPlayer } from '../game/waitingTable';
import type { QuickFoldState } from '../game/fastFold';
import FastFoldButton from '../components/table/FastFoldButton';
import { BuyInDialog, TakeSeatControl } from '../components/TakeSeat';
import { NATIVE_TABLE_WIDTH, PAYOUT_EASING, PAYOUT_FADE_MS, PAYOUT_HOLD_MS, PAYOUT_STOP_PX, PAYOUT_TRANSFER_MS, payoutShares, potOffset, stopShort, type PayoutShare } from '../game/payoutMotion';
import { finishBreakdown, finishPaid, finishPrizeText, finishRefundText, finishTitle, finishToast, freerollWithoutPool, ordinal, PayoutRow, prizeAmount, tablePrizeText } from '../lib/tournamentPrizes';
import { FinishPrizeSplit } from '../components/table/FinishPrizeSplit';
import { cashChips, organizerChipsApi } from '../lib/organizer-chips-api';
import { appLocale } from '../lib/appLocale';
import { playName, finishMoneyText, playMoney, tableAmountKind, wholeChipEvent } from '../lib/tournamentMoney';
import { createStateReader } from '../lib/tableStatePatch';
import { currentRakeNotice, quotedRakeFrom, shownRakeTerms, type RakeNotice } from '../lib/tableRake';

type PlayerState = {
  seat: number; id?: string; nick?: string; country?: string; avatar?: string; stack?: number; bet?: number; totalBet?: number;
  folded?: boolean; allIn?: boolean; inHand?: boolean; addonTaken?: boolean; rebuysUsed?: number; rebuyOfferUntil?: number; pendingChips?: number; sittingOut?: boolean; isBot?: boolean; isMe?: boolean;
  reveal?: boolean; shown?: number[]; showAtEnd?: number[]; cards?: string[]; sitOutNext?: boolean; timeBankCards?: number; chessClockMs?: number; lastAction?: { action: string; amount: number } | null;
  winAmount?: number; bounty?: number; empty?: boolean; reserved?: boolean; mine?: boolean; reservedUntil?: number; disconnected?: boolean; autoStraddle?: boolean; sitOutEndsAt?: number; waitForBlinds?: boolean; waitingForBigBlind?: boolean;
  leaveAfterHand?: boolean; sitOutNextBigBlind?: boolean; sitOutAll?: boolean;
  /** Own seat only: whether to be asked to run it more than once when all-in. */
  runItAsk?: boolean;
  /** Own seat only: remembered run-it choice (null asks each time). */
  runPref?: number | null;
  /** Own seat only: chips paid for the next deal, and the auto-reduce target in BB (0 = off). */
  pendingTopUp?: number; topUpVersion?: number; autoReduceBB?: number;
};

type TableState = {
  canDeal?: boolean; flipBurn?: { endsAt:number }; flipStage?: string;
  icmDeal?: {id:string; status:string; amount:number; reserve:number; accepted:boolean; endsAt:number};
  id: string; tableEpoch?: string; tableVersion?: number; name: string; game: string; sb: number; bb: number; ante: number; seats: number;
  button: number; sbSeat?: number; bbSeat?: number; handNo: number; turnNo?: number; street: string; board: string[]; pot: number; currentBet: number;
  minRaise: number; actor: string | null; actionEndsAt: number; now: number; result: any; botNotes?: readonly BotNote[];
  timeBankUsed?: number[];
  chessClock?: { playerId: number | string; startedAt: number } | null;
  allInEquity?: { handNo: number; board: string[]; estimated: boolean; samples: number; decimalPlaces?: number; players: { seat: number; percent: number }[] } | null;
  pots?: number[];
  players: PlayerState[]; log: any[]; minBuyin?: number; maxBuyin?: number; ownerId?: number | null; private?: boolean; bombPot?: boolean; handId?: string | null;
  walletKind?: 'organizer_chips' | 'play_money'; organizerId?: number | null; organizerBalance?: number; spinTicketValue?: number;
  spin?: {
    chipUnit?: 1 | 100;
    startingChips?: number | null;
    payoutModel?: 'pooled';
    multiplier: number | null;
    prize: number;
    rakePercent?: number;
    rakeAmount?: number;
    entryTotal?: number;
    buyIn?: number;
    /** Places 1-3 from the verified table; null until the first hand draws the Spin. */
    payouts?: number[] | null;
    finished?: { id: string | number; nick: string; place: number; payout: number; bubbleRefund?: number }[];
    winner: any;
  } | null;
  tournament?: { nextPayout?:number; nextPayoutJump?:{place:number;amount:number}|null; wholeChips?: boolean; goDealAvailable?:boolean; rebuyOpen?: boolean; addonOpen?: boolean; reloadVia?: 'tournament' | 'socket'; reloadCurrency?: 'PLAY' | 'USD' | null; breakUntil?: number | null; mysteryBattleStage?: string; id?: string | null; name: string; prizePool: number; level: number; winner: any; mode?: string; bounty?: number; bountyVariant?: string; progressiveBounty?: boolean; ticket?: string; nextBlindAt?: number | null; handsToNextLevel?: number; pausedAt?: number; handForHand?: boolean; managed?: boolean; tableIndex?: number; tables?: number; playersLeft?: number | null; payouts?: PayoutRow[]; chipLeaders?: (number | string)[] | null; buyin?: number | null; fee?: number | null } | null;
  straddle?: boolean;
  straddleAsk?: StraddleAsk | null;
  /** Set only for an all-in player being asked how many times to run it. */
  runAsk?: RunAsk | null;
  runRoundEndsAt?: number | null;
  /** False where a run-it choice never applies (Rush, AoF, Spin, tournaments). */
  runItOffered?: boolean;
  boards?: string[][] | null;
  potLimit?: boolean; allInOrFold?: boolean; maxRaiseTo?: number; raiseLocked?: boolean; actionTimeMs?: number; rake?: number;
  rakePercent?: number; rakeCap?: number;
  /** Rush only: whether this viewer may Fast Fold now (server PokerTable.quickFoldState). */
  quickFold?: QuickFoldState | null;
};


/** The Jackpot intro: the wheel turns, then the prize stays up for a moment. */
const SPIN_SHOW_MS = SPIN_TURN_MS + 1900;
const DEFAULT_ACTION_TIME_MS = 15000;
/** How long a progressive knockout plays on the winner's seat plaque (the CSS runs for 2s). */
const PKO_SEAT_KNOCKOUT_MS = 2200;
/** How long the action bar ignores taps after the squeeze closes (a tap on Open must not reach Raise). */
const SQUEEZE_SETTLE_MS = 450;
/** Wide tables: px from a seat toward the felt centre (and to its right) for its bet, dealer disc and blind. */
const SEAT_MARKERS = { bet: 120, dealer: 92, dealerSide: 46, blind: 72, blindSide: -42 } as const;
/** A touch screen, and a window no wider than a phone, keep your cards above your portrait and your
 *  markers where every seat's are. */
const PLAIN_HERO_MARKERS = { heroBet: SEAT_MARKERS.bet, heroBetSide: 0, heroDealer: SEAT_MARKERS.dealer, heroDealerSide: SEAT_MARKERS.dealerSide, heroBlind: SEAT_MARKERS.blind, heroBlindSide: SEAT_MARKERS.blindSide } as const;
/** The top edge of your cards above your spot on a wide table, at seat scale 1 (table-desktop-pro.css). */
const HERO_HAND_RISE = 72;
/** Half the width of the hand name shown under the board ("Two Pair"), at centre scale 1. */
const HAND_NAME_HALF = 78;
/** Half the width of your hand at seat scale 1: 60 px cards, an Omaha hand fanned to show half of each. */
const heroHandHalf = (cards: number) => (cards >= 4 ? 15 * (cards + 1) : 31 * cards);
/** Your cards stand over your portrait on a wide table, so your markers sit around them, whatever the
 *  hand's width: the bet above their left corner, clear of the board and of the hand name, the blind
 *  beside them on the left and the dealer disc beside them on the right. */
const heroMarkers = (handHalf: number, scale: number, centreScale: number) => ({
  heroBet: (HERO_HAND_RISE + 40) * scale, heroBetSide: -(Math.max(handHalf, HAND_NAME_HALF * centreScale) + 36),
  heroDealer: HERO_HAND_RISE * scale - 6, heroDealerSide: handHalf + 8,
  heroBlind: HERO_HAND_RISE * scale - 14, heroBlindSide: -(handHalf + 14),
});
/** Bet, dealer and blind marker distances drawn for seats at scale 1, moved out with larger seats. */
const scaledReach = <T extends Record<string, number>>(reach: T, scale: number): T =>
  Object.fromEntries(Object.entries(reach).map(([key, px]) => [key, Math.round(px * scale)])) as T;
const LEAVE_TIMEOUT_MS = 5000;
const HOTKEY_HINT_KEYS = ['ggpoker.hotkeyHints'];
const HOTKEY_MAP_KEYS = [HOTKEYS_KEY];
const STACK_MODE_KEYS = ['ggpoker.stackMode'];

function useNarrowScreen(maxWidth = 760) {
  // Also compact the ring on phones held sideways (short viewport, wide width).
  const query = `(max-width: ${maxWidth}px), (max-height: 520px) and (orientation: landscape)`;
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const onChange = () => setNarrow(mq.matches);
    onChange();
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, [query]);
  return narrow;
}

/** Blind posts already show as the seat's SB/BB marker and its bet, so they get no action label. */
const BLIND_POSTS = new Set(['SB', 'BB', 'Post Blind(s)']);
const BOT_FACES = 20;
const botFace = (nick?: string | null) => {
  const sum = [...(nick || 'bot')].reduce((a, c) => a + c.charCodeAt(0), 0);
  return `/assets/avatars/gg-${String((sum % BOT_FACES) + 1).padStart(2, '0')}.jpg`;
};

/** Set once any table was opened, so only the address the page was loaded on counts as a link. */
let enteredTable = false;

export function TablePage({ tableId, minimized, onBrowse, onMove, onTurn }: { onTurn: (id: string, name: string | null) => void; tableId: string; minimized: boolean; onMove: (next?: string) => void; onBrowse: (path: string) => void }) {
  useHoldTips();
  // Socket events and exit acknowledgments can arrive after a switch to another table.
  const parkedRef = useRef(minimized);
  parkedRef.current = minimized;
  function followMove(next: string, stack: number) {
    clearSeatedHere(tableId);
    markSeatedHere(next);
    if (parkedRef.current) onMove(next);
    else navigate(`/table/${next}?buyin=${stack || 0}`);
  }
  const { user, navigate, toast, setOpeningTable, refreshUser, route } = useApp();
  const [state, setState] = useState<TableState | null>(null);
  const [connected, setConnected] = useState(false);
  // True once the connection that is open now has delivered a table state. After a reconnect the page
  // still holds the state from before the outage until the server answers.
  const [stateIsCurrent, setStateIsCurrent] = useState(false);
  const [mySeat, setMySeat] = useState<number | null>(null);
  const [raiseTo, setRaiseTo] = useState(0);
  // Chat lives in its own store so incoming lines never re-render this page (C3).
  const chatStore = useTableChatStore();
  chatStore.setSelf(user?.id ?? null);
  // Stable for the memoised chat panel; the table's own chip format is only known further down.
  const chipRef = useRef<(amount: number) => string>(String);
  const formatSessionChips = useCallback((amount: number) => chipRef.current(amount), []);
  const [showChatBubbles] = useState(readShowChatBubbles);
  const [showReactions] = useState(readShowReactions);
  const [chatReport, setChatReport] = useState<ChatLine | null>(null);
  const timerWarnRef = useRef<string>('');
  const [fx, setFx] = useState<{ id: number; seat: number; amount: number }[]>([]);
  const [winFx, setWinFx] = useState<{ id: number; amount: number; nick: string } | null>(null);
  const [cashDrop, setCashDrop] = useState<CashDropEvent | null>(null);
  const [leaving, setLeaving] = useState(false);
  const ready = connected && stateIsCurrent;
  const [confirmLeave, setConfirmLeave] = useState(false);
  type ExitReceipt = { postedBlinds?: number; buyIn: number; returned: number; net: number; wallet: number };
  const [exitSummary, setExitSummary] = useState<ExitReceipt | null>(null);
  // A leaving socket may receive the receipt without another seat snapshot.
  useEffect(() => { if (exitSummary) void refreshUser(); }, [exitSummary, refreshUser]);
  const [spinShow, setSpinShow] = useState(false);
  const [spinWin, setSpinWin] = useState<any>(null);
  const [tourneyWin, setTourneyWin] = useState<any>(null);
  const [reentry, setReentry] = useState<any>(null);
  /** The GG rebuy offer (its deadline) this player declined; the offer itself comes from the seat. */
  const [rebuyDeclined, setRebuyDeclined] = useState<number | null>(null);
  /** Re-reads the stored add-on answers after the player answers one. */
  // Answers given in this tab, for when browser storage is unavailable.
  const [addonAnswers, setAddonAnswers] = useState<string[]>([]);
  const [allInFx, setAllInFx] = useState(false);
  // Cards shown to the table this hand (cards_shown), drawn with the fade-up.
  const [shownFx, setShownFx] = useState<{ hand: number; seats: Record<number, number[]> }>({ hand: -1, seats: {} });
  const [menuOpen, setMenuOpen] = useState(false);
  const [preAction, setPreAction] = useState<PreAction | null>(null);
  const lastDealtHand = useRef(-1);
  const clockOffset = useRef(0);
  const [rabbit, setRabbit] = useState<string[]>([]);
  const [badBeat, setBadBeat] = useState<BadBeatHit | null>(null);
  const badBeatTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [fourColor, setFourColor] = useState(() => localStorage.getItem('ggpoker.fourcolor') === '1');
  const [animOff, setAnimOff] = useState(() => localStorage.getItem('ggpoker.animations') === '0');
  const [observing, setObserving] = useState(false);
  // Wait-list position and held-seat offer come from the global wait-list state (W4b).
  const { queues: waitQueues, offer: seatOffer, refresh: refreshWaitlist, dismissOffer } = useWaitlist();
  const myTableQueue = waitQueues.find((q) => q.kind === 'table' && q.tableId === tableId && q.position > 0) || null;
  const offerHere = seatOffer && seatOffer.tableId === tableId ? seatOffer : null;
  const offerSeconds = useOfferSeconds(offerHere);
  const offerLive = !!offerHere && offerSeconds > 0;
  const dismissOfferRef = useRef<(id: string) => void>(() => {});
  dismissOfferRef.current = (id: string) => { if (seatOffer?.tableId === id) dismissOffer(); };
  // Why the server held back a seat: the rake rose above what the player was shown. It is shown
  // only while it describes the live table; a table replaced after a drop makes it stale.
  const [rakeNotice, setRakeNotice] = useState<RakeNotice | null>(null);
  const lastRakeNoticeRef = useRef('');
  const shownNotice = currentRakeNotice(rakeNotice, state);
  const seatsHeld = !offerLive && state?.players.some(p => p.empty && p.reserved && !p.mine)
    && !state.players.some(p => p.isBot || (p.empty && (!p.reserved || p.mine)));
  const waitBannerText = offerLive && offerHere ? (
    <><b>Seat available.</b> Seat {offerHere.seat + 1} is held for you{' '}
      <span aria-hidden="true" style={{ fontVariantNumeric: 'tabular-nums' }}>· {formatCountdown(offerSeconds)}</span></>
  ) : myTableQueue
    ? `You are ${queuePositionLabel(myTableQueue)} on the waiting list. We will hold the next open seat for you.`
    : shownNotice ? shownNotice.text
    : seatsHeld ? 'The remaining seats are reserved.' : 'You are observing this table. Take a seat to join the action.';
  const [rebuyOpen, setRebuyOpen] = useState(false);
  const [rebuyAmount, setRebuyAmount] = useState(0);
  const [rebuyOffer, setRebuyOffer] = useState<{ min: number; max: number; until: number } | null>(null);
  // Add Chips idempotency: a fresh key each time the dialog opens, reused by any resend.
  const rebuyKey = useRef('');
  useEffect(() => { if (rebuyOpen) rebuyKey.current = crypto.randomUUID(); }, [rebuyOpen]);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [removeAmount, setRemoveAmount] = useState(0);
  const [notes, setNotes] = useState<Record<string, { note: string; color: string }>>({});
  const [noteTarget, setNoteTarget] = useState<PlayerState | null>(null);
  const [playerProfile, setPlayerProfile] = useState<any>(null);
  const [friendAdded, setFriendAdded] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [muteOpen, setMuteOpen] = useState(false);
  const [mutes, setMutes] = useState<number[]>([]);
  const [noteText, setNoteText] = useState('');
  const [noteColor, setNoteColor] = useState(DEFAULT_NOTE_COLOR);
  const [noteLabels, setNoteLabels] = useState<string[]>(() => normalizeLabels(null));
  const [autoRebuy, setAutoRebuy] = useState(() => localStorage.getItem('ggpoker.autorebuy') === '1');
  const [autoMuck, setAutoMuck] = useState(() => localStorage.getItem('ggpoker.automuck') !== '0');
  const [autoTopup] = useState(() => localStorage.getItem('ggpoker.autoTopup') === '1');
  const [topupTrigger] = useState(() => Number(localStorage.getItem('ggpoker.topupTrigger') || 25));
  const [topupTarget] = useState(() => Number(localStorage.getItem('ggpoker.topupTarget') || 100));
  const [cardBack] = useState(readCardBack);
  const [cardFront] = useState(() => localStorage.getItem('ggpoker.cardFront') || 'official');
  const [globalRoomBg] = useState(() => localStorage.getItem('ggpoker.roomBg') || 'featured');
  const [showHand] = useState(() => localStorage.getItem('ggpoker.showHand') !== '0');
  const [joinWaitForBlinds, setJoinWaitForBlinds] = useState(readJoinWaitForBlinds);
  const joinWaitRef = useRef(joinWaitForBlinds);
  joinWaitRef.current = joinWaitForBlinds;
  const changeJoinWait = (wait: boolean) => { setJoinWaitForBlinds(wait); saveJoinWaitForBlinds(wait); };
  // Hotkey preferences are live: Settings → Apply (or the table menu) in any window updates them.
  const hotkeyHints = usePref(() => localStorage.getItem('ggpoker.hotkeyHints') !== '0', HOTKEY_HINT_KEYS);
  const hotkeyPrefs = usePref(readHotkeyPrefs, HOTKEY_PREF_KEYS);
  const hotkeyMap = usePref(readHotkeys, HOTKEY_MAP_KEYS);
  // Latest handlers for hotkeys that are not table actions (kept in refs so the key
  // listener does not re-subscribe on every render).
  const hotkeyAnyTimeRef = useRef<Partial<Record<HotkeyAction, () => void>>>({});
  const hotkeyPresetRef = useRef<(index: number) => void>(() => {});
  const [dealSpeed] = useState(readDealSpeed);
  const [bettingOptions, setBettingOptions] = useState(readBettingOptions);
  const setConfirmBets = (on: boolean) => {
    const next = withConfirmBets(bettingOptions, on);
    setBettingOptions(next);
    try { localStorage.setItem(BETTING_OPTIONS_KEY, JSON.stringify(next)); } catch { /* private mode: keep for this session */ }
  };
  const confirmBets = bettingOptions.confirm === 'always';
  const [proposal, setPendingBet] = useState<{ action: 'raise' | 'allin'; amount: number; handNo: number; turnNo: number } | null>(null);
  const pendingBet = ready && proposal && state && proposal.handNo === state.handNo && proposal.turnNo === state.turnNo ? proposal : null;
  const actionBarRef = useRef<HTMLDivElement | null>(null);
  const [squeezeWanted, setSqueezeWanted] = useState(() => localStorage.getItem('openpoker.revealAnimation') !== '0');
  const [squeezeAccess, setSqueezeAccess] = useState<{ table: string; allowed: boolean } | null>(null);
  const squeezeAllowed = squeezeAccess?.table === tableId && squeezeAccess.allowed;
  const squeezeEnabled = squeezeWanted && squeezeAllowed;
  useEffect(() => {
    let cancelled = false;
    const refresh = () => squeezePluginApi.access(tableId).then(({ access }) => {
      if (!cancelled) setSqueezeAccess({ table: tableId, allowed: access.allowed });
    }).catch(() => { if (!cancelled) setSqueezeAccess({ table: tableId, allowed: false }); });
    refresh();
    window.addEventListener('focus', refresh);
    return () => { cancelled = true; window.removeEventListener('focus', refresh); };
  }, [tableId, user?.id]);
  const [squeezing, setSqueezing] = useState(false);
  // The squeeze's Open button sits where Raise is; for a moment after the panel closes the bar
  // ignores taps, so the tap that opened the cards never lands on Raise.
  const [squeezeSettling, setSqueezeSettling] = useState(false);
  const wasSqueezingRef = useRef(false);
  const squeezeHostRef = useRef<HTMLDivElement | null>(null);
  const squeezeHandRef = useRef<number | null>(null);
  const firstStateRef = useRef(true);
  const [betPrefs, setBetPrefs] = useState(readBetPrefs);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const saveBetPrefs = (next: BetPrefs) => { setBetPrefs(next); try { localStorage.setItem('ggpoker.betPrefs', JSON.stringify(next)); } catch { /* private mode: keep for this session */ } };
  const stackMode = usePref<StackMode>(readStackMode, STACK_MODE_KEYS);
  const [cardAnim, setCardAnim] = useState<'deal' | 'flip' | 'slide' | 'off'>(() => {
    const saved = localStorage.getItem('ggpoker.cardAnim');
    return saved === 'flip' || saved === 'slide' || saved === 'off' ? saved : 'deal';
  });
  const chooseCardAnim = (anim: 'deal' | 'flip' | 'slide' | 'off') => {
    setCardAnim(anim);
    localStorage.setItem('ggpoker.cardAnim', anim);
  };
  const [buttonLayout, setButtonLayout] = useState<'bottom' | 'side' | 'float'>(() => {
    const saved = localStorage.getItem('ggpoker.buttonLayout');
    return saved === 'side' || saved === 'float' ? saved : 'bottom';
  });
  const chooseLayout = (layout: 'bottom' | 'side' | 'float') => {
    setButtonLayout(layout);
    localStorage.setItem('ggpoker.buttonLayout', layout);
  };
  const [fxEffect, setFxEffect] = useState<FxName | null>(null);
  const clearFx = useCallback(() => setFxEffect(null), []);
  const [bountyReveals,setBountyReveals]=useState<BountyAward[]>([]);
  const finishBountyReveal=useCallback(()=>setBountyReveals(q=>q.slice(1)),[]);
  // Progressive knockouts play on the winner's seat plaque (keyed by player id), not as a pop-up.
  const [seatKnockouts,setSeatKnockouts]=useState<Record<string,SeatKnockoutFx>>({});
  const playBountyReveal=useCallback((big:boolean)=>{sound.play('coin');if(big)sound.play('fireworks',{volume:.7});},[]);
  const spinIntroSeen = useRef(false);
  const [squeeze, setSqueeze] = useState(false);
  const autoRebuyPending = useRef(false);
  const spinSeen = useRef(false);
  const [now, setNow] = useState(Date.now());
  const [chipShuffleOn] = useState(() => localStorage.getItem('ggpoker.chipShuffle') !== '0');
  const [chipShuffle, setChipShuffle] = useState<{ frame: number; key: number } | null>(null);
  const [showdownReveals, setShowdownReveals] = useState<Record<number, number>>({});
  // Best-five winner focus starts when the reveal sequence completes (native WIN timing).
  const [focusReady, setFocusReady] = useState(false);
  // Run it 2-3 times: deal the boards one by one, then name each board's winner; seats show their
  // winnings only once that show is over (runHeld).
  const runBoardsKey = JSON.stringify(state?.boards || []);
  const runResultsKey = JSON.stringify(state?.result?.byBoard || []);
  const runPlan = useMemo(() => ((state?.boards?.length ?? 0) > 1 ? runSchedule(state!.boards!) : null), [state?.handNo, runBoardsKey]);
  const runAwards = useMemo(() => boardAwards(state?.result?.byBoard), [state?.handNo, runResultsKey]);
  const [finishedRunBoards, setFinishedRunBoards] = useState<{ hand: number; count: number }>({ hand: -1, count: 0 });
  const [shownRunAwards, setShownRunAwards] = useState<{ hand: number; count: number }>({ hand: -1, count: 0 });
  const playedRunAwards = useRef({ hand: -1, count: 0 });
  const soundedRunBoards = useRef({ hand: -1, boards: new Set<number>() });
  const [awardVectors, setAwardVectors] = useState<Record<string, [number, number]>>({});
  const [runReleasedHand, setRunReleasedHand] = useState<number | null>(null);
  const runHeld = !!runPlan && state?.street === 'ended' && runReleasedHand !== state?.handNo;
  useEffect(() => {
    if (state?.street !== 'ended' || (!runPlan && !state.allInEquity)) return;
    const hand = state.handNo;
    const duration = runPlan?.done ?? showdownComplete(state.players.filter(p => p.reveal && !p.folded).map(p => p.seat));
    const id = window.setTimeout(() => setRunReleasedHand(hand), duration);
    return () => window.clearTimeout(id);
  }, [runPlan, state?.street, state?.handNo, state?.allInEquity?.handNo]);
  // My hands may list a result once the table has finished showing it. The last hand of an event has no next hand.
  const [resultShown, setResultShown] = useState('');
  useEffect(() => {
    if (state?.street !== 'ended') return;
    const hand = `${tableId}:${state.handNo}`;
    const shownAfter = runPlan?.done ?? showdownComplete(state.players.filter((p) => p.reveal && !p.folded).map((p) => p.seat));
    const id = window.setTimeout(() => setResultShown(hand), shownAfter + MUCK_AFTER_PAYOUT_MS);
    return () => window.clearTimeout(id);
  }, [runPlan, state?.street, state?.handNo, tableId]);
  // All-in hands stay face up through the runout and the payout; once the money has reached the winner the
  // losing hands are mucked (mucksAfterPayout), and only the winners' cards stay on the table.
  const [muckedHand, setMuckedHand] = useState<number | null>(null);
  useEffect(() => {
    if (state?.street !== 'ended' || runReleasedHand == null || runReleasedHand !== state.handNo) return;
    const hand = runReleasedHand;
    const id = window.setTimeout(() => setMuckedHand(hand), MUCK_AFTER_PAYOUT_MS);
    return () => window.clearTimeout(id);
  }, [runReleasedHand, state?.handNo, state?.street]);
  const losersMucked = state?.street === 'ended' && muckedHand === state.handNo;
  useEffect(() => {
    const hand = state?.handNo;
    setShownRunAwards({ hand: hand ?? -1, count: 0 });
    setFinishedRunBoards({ hand: hand ?? -1, count: 0 });
    setAwardVectors({});
    if (!runPlan || hand == null || state?.street !== 'ended') return;
    const timers = runPlan.resultAt.map((at, index) => window.setTimeout(() => {
      setShownRunAwards((current) => current.hand === hand ? { hand, count: Math.max(current.count, index + 1) } : current);
    }, at));
    if (soundedRunBoards.current.hand !== hand) soundedRunBoards.current = { hand, boards: new Set() };
    runPlan.delays.forEach((delays, index) => {
      const dealt = delays.filter((delay): delay is number => delay !== null);
      timers.push(window.setTimeout(() => {
        setFinishedRunBoards(current => current.hand === hand ? { hand, count: Math.max(current.count, index + 1) } : current);
      }, (dealt.length ? Math.max(...dealt) : 0) + 500));
      if (!dealt.length) return;
      timers.push(window.setTimeout(() => {
        if (soundedRunBoards.current.boards.has(index)) return;
        soundedRunBoards.current.boards.add(index);
        sound.play('flop', { volume: .55 });
      }, Math.max(...dealt)));
    });
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [runPlan, state?.street, state?.handNo]);
  useEffect(() => {
    if (shownRunAwards.hand !== state?.handNo || shownRunAwards.count === 0) return;
    const stage = stageRef.current;
    const boardIndex = shownRunAwards.count - 1;
    const row = stage?.querySelector<HTMLElement>(`.multi-board[data-board="${boardIndex + 1}"]`);
    if (!stage || !row) return;
    if (playedRunAwards.current.hand !== state!.handNo || playedRunAwards.current.count < shownRunAwards.count) {
      playedRunAwards.current = { hand: state!.handNo, count: shownRunAwards.count };
      sound.play('gather', { volume: .45 });
      for (const share of payoutShares(state?.result?.byBoard?.[boardIndex] || [])) awardPot(share, boardIndex);
    }
    const stageBox = stage.getBoundingClientRect();
    const rowBox = row.getBoundingClientRect();
    const startX = rowBox.left + rowBox.width / 2 - stageBox.left;
    const startY = rowBox.top + rowBox.height / 2 - stageBox.top;
    setAwardVectors((current) => {
      const next = { ...current };
      for (const seat of runAwards[boardIndex]?.seats || []) {
        const [x, y] = seatPosOf(seat);
        next[`${boardIndex}-${seat}`] = [x * stageBox.width / 100 - startX, y * stageBox.height / 100 - startY];
      }
      return next;
    });
  }, [shownRunAwards, state?.handNo, runAwards]);
  const chipShuffleTimer = useRef<number | null>(null);
  const chipShuffleIdle = useRef<number | null>(null);
  const tableRef = useRef<HTMLDivElement>(null);
  /** The rail box: seats, felt, pot and every table animation are laid out in its percentages. */
  const stageRef = useRef<HTMLDivElement>(null);
  const layoutRef = useRef<Spot[]>(seatLayout(6, 'wide'));
  const stageModeRef = useRef<'wide' | 'portrait'>('wide');
  const wsRef = useRef<WebSocket | null>(null);
  const stateRef = useRef<TableState | null>(null);
  /**
   * GG tells the table once when the rebuy period closes. The last state this player saw is kept
   * per tournament, so a table move or final-table merge at the cutoff cannot lose the notice; a
   * spectator or a player who first sees the period closed gets none.
   */
  const noteRebuyPeriod = (s: TableState) => {
    const t = s.tournament;
    if (!t?.id || !user || !s.players.some((p) => p && p.isMe) || typeof t.rebuyOpen !== 'boolean') return;
    const key = rebuyPeriodKey(user.id, t.id);
    const prev = stateRef.current?.tournament;
    let wasOpen: boolean | undefined = prev && prev.id === t.id ? prev.rebuyOpen : undefined;
    if (wasOpen === undefined) {
      try { const seen = sessionStorage.getItem(key); wasOpen = seen == null ? undefined : seen === '1'; } catch { /* storage off */ }
    }
    const notice = rebuyClosedNotice({ wasOpen, isOpen: t.rebuyOpen, finished: !!t.winner });
    if (notice) toast({ kind: 'info', ...notice });
    try { sessionStorage.setItem(key, t.rebuyOpen ? '1' : '0'); } catch { /* storage off */ }
  };
  const mySeatRef = useRef<number | null>(null);
  const fxId = useRef(1);
  const retry = useRef<number | null>(null);
  const everJoined = useRef(false);
  const firstTries = useRef(0);
  const leftTable = useRef(false);
  const tableEpoch = useRef<string | null>(null);
  const lastSeq = useRef(0);

  const [globalTheme] = useState(() => localStorage.getItem('ggpoker.theme') || 'Green');
  const [lookOverrides, setLookOverrides] = useState<LookOverrides>(() => parseLookOverrides(localStorage.getItem(LOOK_KEY)));
  const { theme, roomBg } = resolveLook({ theme: globalTheme, roomBg: globalRoomBg }, lookOverrides, tableId);
  const hasLookOverride = !!lookOverrides[tableId];
  const setTableLook = (patch: LookOverride | null) => {
    const next = withLookOverride(lookOverrides, tableId, patch);
    setLookOverrides(next);
    try { localStorage.setItem(LOOK_KEY, JSON.stringify(next)); } catch { /* storage full or blocked: keep in memory */ }
  };
  useEffect(() => {
    // Another tab changed a table's look: follow it.
    const onStorage = (e: StorageEvent) => { if (e.key === LOOK_KEY) setLookOverrides(parseLookOverrides(e.newValue)); };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  const query = new URLSearchParams(minimized ? 'resume=1' : window.location.hash.split('?')[1] || '');
  const buyin = Number(query.get('buyin') || 0);
  const observe = query.get('observe') === '1';
  const seatParam = query.get('seat');
  const quotedRake = quotedRakeFrom(query);
  // Kept for this visit only: choosing the table in the lobby later is the player's own decision.
  const fromLink = useRef(!enteredTable && openedFromLink(window.location.hash));
  useEffect(() => { enteredTable = true; }, []);

  useEffect(() => {
    if (!user) { navigate('/login'); }
  }, [user]);

  // The socket belongs to the account, not to one copy of its profile: refreshing the balance
  // (Add Chips, the cashier) hands back a new user object and must not leave and rejoin the table.
  const userKey = user ? String(user.id) : '';
  const connect = useCallback(() => {
    if (!userKey || !hasAuthSession()) return;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const token = getToken();
    const ws = new WebSocket(`${proto}://${location.host}/ws`, token ? ['dangg.v1', `auth.${token}`] : ['dangg.v1']);
    wsRef.current = ws;
    const readState = createStateReader();
    let firstSnapshot = true;
    let opened = false;
    ws.addEventListener('open', () => { opened = true; firstTries.current = 0; });
    ws.onopen = () => {
      if (wsRef.current !== ws) return;
      setStateIsCurrent(false);
      setConnected(true);
      // A shared link keeps observe=1 in the address after its visitor sits down: a reconnect then
      // asks for that seat back instead of turning the player into a spectator.
      const watching = observe && !wasSeatedHere(tableId);
      const url = new URL(window.location.href);
      const [route, search] = url.hash.split('?');
      const params = new URLSearchParams(search);
      // A login on another device has no tab memory. Never buy in if the seat expired in transit.
      const rejoin = params.get('resume') === '1' || everJoined.current || wasSeatedHere(tableId) || fromLink.current;
      const intent = route === '#/table/' + tableId ? params.get('spinEntry') : null;
      let spinInsurance = false;
      if (intent) {
        params.delete('spinEntry');
        history.replaceState(history.state,'',route+'?'+params);
        spinInsurance = consumeSpinIntent(intent,tableId,Number(userKey),buyin);
        if (!spinInsurance && !rejoin && !watching) {
          toast({kind:'error',title:'Spin entry expired',body:'Choose your entry again in the lobby.'});
          ws.close(); navigate('/lobby?game=spin'); return;
        }
      }
      ws.send(JSON.stringify({ type: 'join_table', tableId, buyin, observe: watching, rejoin, ...(quotedRake && !watching ? { quotedRake } : {}), ...(spinInsurance && !watching ? {spinInsurance:true} : {}), seat: seatParam != null ? Number(seatParam) : null, waitForBlinds: joinWaitRef.current, statePatches: true }));
    };
    let ownFinish = false;
    ws.onmessage = (ev) => {
      if (wsRef.current !== ws) return;
      let msg: any;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.type === 'tournament_finish' && msg.tableId === tableId && !observe && String(msg.finish?.id) === userKey) {
        ownFinish = true;
        clearSeatedHere(tableId);
        setOpeningTable(null);
        setTourneyWin({ ...msg.finish, prize: msg.finish.payout, tournamentId: msg.tournamentId });
        void refreshUser();
        return;
      }
      if (msg.type === 'tournament_cancelled' && msg.tableId === tableId) {
        leftTable.current = true;
        everJoined.current = false;
        clearSeatedHere(tableId);
        setOpeningTable(null);
        setStateIsCurrent(false);
        setState(null);
        ws.close();
        void refreshUser();
        toast({ kind: 'info', title: 'Tournament cancelled', body: 'Check your transaction history for any refunds.' });
        if (parkedRef.current) onMove();
        else navigate('/tournaments');
        return;
      }
      if (msg.type === 'state' || msg.type === 'state_patch') {
        const s = readState(msg) as TableState | null;
        if (!s) { ws.close(); return; } // Changes without a state to apply them to: reconnect for a full one.
        const replay = firstSnapshot && replayedHand(stateRef.current, s);
        if (replay) toast({ kind: 'info', title: `Hand #${replay} voided`, body: 'The server restarted. Your chips were returned and the hand is being redealt.' });
        const champion = recoveredChampion(firstSnapshot, s.tournament?.winner, user?.id);
        firstSnapshot = false;
        if (champion) {
          setTourneyWin((previous: any) => previous ?? { ...champion, tableName: s.name });
          void refreshUser();
        }
        tableEpoch.current = s.tableEpoch || null;
        lastSeq.current = s.tableVersion || 0;
        const collected = collectedWagers(stateRef.current, s);
        noteRebuyPeriod(s);
        stateRef.current = s;
        collected.forEach((w) => collectWager(w.seat));
        setState(s);
        setStateIsCurrent(true);
        clockOffset.current = s.now - Date.now();
        const mine = s.players.find((p) => p.isMe);
        if (mine) { mySeatRef.current = mine.seat; setMySeat(mine.seat); }
        // Once per hand: this handler closes over stale state, so track the hand in a ref.
        if (s.street === 'preflop' && lastDealtHand.current !== s.handNo) {
          lastDealtHand.current = s.handNo;
          sound.play('deal', { volume: .75 });
        }
        if (s.spin && !spinSeen.current) {
          spinSeen.current = true;
          setSpinShow(true);
          sound.play('wheel');
          window.setTimeout(() => sound.play('wheelTick', { volume: .5 }), 400);
          if (s.spin.payoutModel === 'pooled') window.setTimeout(() => sound.play('cheer', { volume: .7 }), 1800);
          window.setTimeout(() => setSpinShow(false), SPIN_SHOW_MS);
        }
      } else if (msg.type === 'joined') {
        everJoined.current = true;
        leftTable.current = false;
        if (!msg.observe) { markSeatedHere(tableId); rememberRecentTable(tableId, msg.userId); }
        setMySeat(msg.seat);
        if (msg.observe) {
          setObserving(true);
          if (parkedRef.current) onMove();
        } else {
          setObserving(false);
          // Keep the seat's auto-muck preference in sync with this device.
          ws.send(JSON.stringify({ type: 'option', tableId, autoMuck }));
        }
        if (msg.waitlist) refreshWaitlist();
        // Sitting down accepts a seat held for us here.
        if (!msg.observe) dismissOfferRef.current(tableId);
        setOpeningTable(null);
      } else if (msg.type === 'rake_notice') {
        setRakeNotice({ text: msg.notice, percent: Number(msg.rakePercent), cap: Number(msg.rakeCap) || 0 });
        // A reconnect repeats an unchanged notice: say it once.
        if (lastRakeNoticeRef.current !== msg.notice) toast({ kind: 'info', title: 'The rake changed', body: msg.notice });
        lastRakeNoticeRef.current = msg.notice;
      } else if (msg.type === 'tourney_reload' && msg.kind === 'addon' && msg.applied) {
        void refreshUser();
        toast({ kind: 'success', title: 'Add-on added', body: 'Your tournament stack has been updated.' });
      } else if (msg.type === 'waitlist') {
        refreshWaitlist();
        setObserving(true);
        toast({ kind: 'info', title: 'Waitlist', body: `You are #${msg.position || 1} in line. We will hold the next seat for you.` });
      } else if (msg.type === 'rush_queued') {
        toast({ kind: 'info', title: 'Fast Fold queue', body: 'Waiting for the next open Fast Fold seat — you are sitting out meanwhile.' });
      } else if (msg.type === 'rush_move') {
        toast({ kind: 'info', title: 'Fast Fold', body: 'New table, same stack.' });
        // The seat moved: the next join is a rejoin there (never a fresh buy-in), not here.
        followMove(msg.tableId, msg.stack);
      } else if (msg.type === 'table_move') {
        // A tournament flight balanced or broke: the stack travels, the view follows.
        const where = msg.index ? `table ${msg.index}` : 'the next table';
        toast({
          kind: 'info',
          title: msg.reason === 'break' ? 'Table break' : 'Tables balanced',
          body: `Moving to ${where} — your stack comes with you.`,
        });
        followMove(msg.tableId, msg.stack);
      } else if (msg.type === 'table_break' || (msg.type === 'event' && msg.event?.type === 'table_break')) {
        if (ownFinish) return;
        const tournamentId = stateRef.current?.tournament?.id;
        // `observe` comes from the URL, so it is stable inside this closure.
        if (observe && tournamentId) {
          // A watcher follows the field to the busiest remaining flight.
          fetch(`/api/tournaments/${encodeURIComponent(tournamentId)}/watch`, { headers: { authorization: `Bearer ${getToken()}` } })
            .then((r) => r.json())
            .then((r) => {
              if (wsRef.current !== ws || !r.tableId || r.tableId === tableId) return;
              toast({ kind: 'info', title: 'Table break', body: 'Following the field to the next table.' });
              navigate(`/table/${r.tableId}?observe=1`);
            })
            .catch(() => { /* stay on the closed table */ });
        } else {
          toast({ kind: 'info', title: 'Table break', body: 'This table broke; the players were moved to the remaining tables.' });
        }
      } else if (msg.type === 'event') {
        const e = msg.event;
        if (tableEpoch.current && e.tableEpoch && e.tableEpoch !== tableEpoch.current) { ws.close(); return; }
        if (e.seq && lastSeq.current && e.seq > lastSeq.current + 1) { ws.close(); return; }
        if (e.seq) lastSeq.current = e.seq;
        handleEvent(e);
      } else if (msg.type === 'chat_history') {
        if (msg.tableId === tableId) chatStore.receiveHistory(msg.lines);
      } else if (msg.type === 'error') {
        if (msg.error === 'login required') {
          everJoined.current = false;
          setConnected(false);
          setState(null);
          ws.close();
          navigate('/login');
          return;
        }
        toast({ kind: 'error', title: 'Table', body: msg.error });
      }
    };
    ws.onclose = () => {
      if (wsRef.current !== ws) return;
      setConnected(false);
      const next = afterTableClose({ left: leftTable.current, joined: everJoined.current, opened, tries: firstTries.current });
      if (next === 'stop') return;
      if (next === 'give-up') {
        toast({ kind: 'error', title: 'Could not open the table', body: 'Too many tables may be open on your network. Close some, wait a minute, then try again.' });
        return;
      }
      if (!everJoined.current) firstTries.current += 1;
      retry.current = window.setTimeout(() => { if (wsRef.current === ws) connect(); }, 1600);
    };
    ws.onerror = () => { /* handled by close */ };
  }, [tableId, userKey]);

  const pushStack = (to: [number, number]) => {
    const el = stageRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const stack = document.createElement('div');
    stack.className = 'push-stack';
    stack.innerHTML = '<i></i><i></i><i></i><i></i>';
    stack.style.left = `${r.width * 0.5}px`;
    stack.style.top = `${r.height * 0.45}px`;
    el.appendChild(stack);
    const dx = (r.width * (to[0] - 50)) / 100;
    const dy = (r.height * (to[1] - 45)) / 100;
    stack.animate([
      { transform: 'translate(-50%,-50%) scale(.7)', opacity: 0 },
      { transform: `translate(calc(-50% + ${dx * 0.45}px), calc(-50% + ${dy * 0.45 - 34}px)) scale(1.08)`, opacity: 1, offset: 0.55 },
      { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(.95)`, opacity: 1 },
      { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(.8)`, opacity: 0 },
    ], { duration: 900, easing: 'cubic-bezier(.22,.8,.3,1)' });
    window.setTimeout(() => stack.remove(), 950);
  };

  // Street end: each wager slides from its seat anchor into the pot (native 400 ms, ease-out cubic).
  const collectWager = (seat: number) => {
    const el = stageRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const from = inward(seatPosOf(seat), r, stageModeRef.current === 'portrait' ? 74 : r.height < 300 ? 54 : 120);
    const chipEl = document.createElement('div');
    chipEl.className = 'collect-chip';
    chipEl.style.left = `${(r.width * from[0]) / 100}px`;
    chipEl.style.top = `${(r.height * from[1]) / 100}px`;
    el.appendChild(chipEl);
    const dx = (r.width * (50 - from[0])) / 100;
    const dy = (r.height * (45 - from[1])) / 100;
    chipEl.animate([
      { transform: 'translate(-50%,-50%)' },
      { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))` },
    ], { duration: COLLECT_MS, easing: COLLECT_EASING, fill: 'forwards' });
    window.setTimeout(() => chipEl.remove(), COLLECT_MS + 20);
  };

  const awardPot = (share: PayoutShare, boardIndex?: number) => {
    const el = stageRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const [ox, oy] = potOffset(share.potIndex, r.width);
    const boardRow = boardIndex === undefined ? null : el.querySelector(`.multi-board[data-board="${boardIndex + 1}"]`)?.getBoundingClientRect();
    const from: [number, number] = boardRow
      ? [boardRow.left + boardRow.width / 2 - r.left + ox, boardRow.top + boardRow.height / 2 - r.top + oy]
      : [r.width * 0.5 + ox, r.height * 0.45 + oy];
    const [sx, sy] = seatPosOf(share.seat);
    const to = stopShort(from, [(r.width * sx) / 100, (r.height * sy) / 100], PAYOUT_STOP_PX * (r.width / NATIVE_TABLE_WIDTH));
    const node = document.createElement('div');
    node.className = 'payout-share';
    if (boardIndex !== undefined) node.dataset.board = String(boardIndex + 1);
    node.dataset.amount = String(share.amount);
    node.dataset.seat = String(share.seat);
    node.style.left = `${from[0]}px`;
    node.style.top = `${from[1]}px`;
    const label = document.createElement('span');
    // The socket handler keeps the first render's closures: read the live table state here.
    const tourney = !!stateRef.current?.tournament || stateRef.current?.walletKind === 'organizer_chips';
    label.textContent = tourney ? Math.round(share.amount).toLocaleString(appLocale()) : playMoney(share.amount);
    node.appendChild(document.createElement('i'));
    node.appendChild(label);
    el.appendChild(node);
    const total = PAYOUT_TRANSFER_MS + PAYOUT_HOLD_MS + PAYOUT_FADE_MS;
    const at = `translate(calc(-50% + ${to[0] - from[0]}px), calc(-50% + ${to[1] - from[1]}px))`;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) node.style.transform = at;
    else node.animate([
      { transform: 'translate(-50%,-50%)', opacity: 1, easing: PAYOUT_EASING },
      { transform: at, opacity: 1, offset: PAYOUT_TRANSFER_MS / total },
      { transform: at, opacity: 1, offset: (PAYOUT_TRANSFER_MS + PAYOUT_HOLD_MS) / total },
      { transform: at, opacity: 0 },
    ], { duration: total, fill: 'forwards' });
    window.setTimeout(() => node.remove(), total + 50);
  };

  const flyChips = (from: [number, number], to: [number, number], count = 3, color = '#d9a83c') => {
    const el = stageRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    for (let i = 0; i < count; i++) {
      const chip = document.createElement('div');
      chip.className = 'fly-chip';
      chip.style.background = `radial-gradient(circle at 35% 30%, #fff3c4, ${color} 55%, #5b3d06 100%)`;
      chip.style.left = `${(r.width * from[0]) / 100 + (Math.random() - 0.5) * 26}px`;
      chip.style.top = `${(r.height * from[1]) / 100 + (Math.random() - 0.5) * 18}px`;
      el.appendChild(chip);
      const dx = (r.width * (to[0] - from[0])) / 100;
      const dy = (r.height * (to[1] - from[1])) / 100;
      chip.animate([
        { transform: 'translate(-50%,-50%) scale(.7)', opacity: 0 },
        { transform: `translate(calc(-50% + ${dx * 0.55}px), calc(-50% + ${dy * 0.55 - 26}px)) scale(1.05)`, opacity: 1, offset: 0.6 },
        { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(.85)`, opacity: 0 },
      ], { duration: 540 + Math.random() * 140, delay: i * 55, easing: 'cubic-bezier(.2,.8,.3,1)' });
      window.setTimeout(() => chip.remove(), 800 + i * 55);
    }
  };

  const handleEvent = (evt: any) => {
    if (evt.type === 'action') {
      const map: Record<string, any> = { fold: 'fold', check: 'check', call: 'call', bet: 'bet', raise: 'raise', allin: 'allin' };
      const key = map[evt.action];
      if (key) sound.play(key, { volume: key === 'fold' ? .55 : .8 });
      if (evt.allIn) { setAllInFx(true); setTimeout(() => setAllInFx(false), 1600); sound.play('allin'); }
      if (evt.amount || evt.paid) {
        const id = fxId.current++;
        setFx((prev) => [...prev, { id, seat: evt.seat, amount: evt.amount || evt.paid }]);
        window.setTimeout(() => setFx((prev) => prev.filter((f) => f.id !== id)), 1100);
        const s = stateRef.current;
        const p = s?.players.find((x) => x.seat === evt.seat);
        if (p) {
          const pos = seatPosOf(evt.seat);
          flyChips(pos, [50, 45], evt.action === 'raise' || evt.action === 'bet' ? 4 : 2);
        }
      }
    } else if (evt.type === 'street') {
      setAllInFx(false);
      sound.play('flop', { volume: .7 });
    } else if (evt.type === 'win') {
      setAllInFx(false);
      const s = stateRef.current;
      // Showdowns turn the cards in seat order before the badge and pot move.
      const isShowdown = evt.reason === 'showdown';
      const revealSeats = isShowdown ? (evt.hands || []).filter((h: any) => h.cards).map((h: any) => h.seat) : [];
      const plan = isShowdown ? showdownPlan(revealSeats, evt.showFirst) : [];
      const revealDone = isShowdown ? showdownComplete(revealSeats) : 0;
      // Multi-board chip transfers are driven by each board's state-based award, not this aggregate event.
      const fxAt = (evt.runs ?? 1) > 1 && Array.isArray(evt.boards) ? Math.max(revealDone, runSchedule(evt.boards).done) : revealDone;
      setFocusReady(false);
      if (isShowdown) window.setTimeout(() => setFocusReady(true), fxAt);
      if (plan.length) {
        setShowdownReveals(Object.fromEntries(plan.map((r) => [r.seat, r.at])));
        window.setTimeout(() => setShowdownReveals({}), fxAt + 700);
      }
      // Native per-pot awards: one transfer per pot share from that pot's own position.
      const withSeats = (evt.winners || []).map((w: any) => ({ ...w, seat: typeof w.seat === 'number' ? w.seat : s?.players.find((x) => x.id === w.id)?.seat }));
      for (const share of payoutShares((evt.runs ?? 1) > 1 && Array.isArray(evt.byBoard) ? [] : withSeats)) {
        window.setTimeout(() => awardPot(share), fxAt);
        window.setTimeout(() => pushStack(seatPosOf(share.seat)), fxAt + PAYOUT_TRANSFER_MS);
      }
      window.setTimeout(() => sound.play('win', { volume: .9 }), fxAt);
      window.setTimeout(() => sound.play('gather', { volume: .6 }), fxAt + 450);
      const heroId = stateRef.current?.players.find((p) => p.isMe)?.id;
      const mine = (evt.winners || []).filter((x: any) => x.id === heroId);
      if (heroWon(mine)) {
        const total = mine.reduce((a: number, x: any) => a + (x.amount || 0), 0);
        window.setTimeout(() => {
          setWinFx({ id: fxId.current++, amount: total, nick: mine[0].nick });
          window.setTimeout(() => setWinFx(null), WIN_BANNER_MS);
        }, fxAt);
      }
      if (Array.isArray(evt.cards)) sound.play('show', { volume: .5 });
    } else if (evt.type === 'insurance_bought') {
      toast({ kind: 'info', title: 'Insurance bought', body: `Premium ${playMoney(evt.premium)} for the next hand` });
    } else if (evt.type === 'insurance_paid') {
      toast({ kind: 'reward', title: 'Insurance paid', body: playMoney(evt.amount) });
    } else if (evt.type === 'cashdrop') {
      setCashDrop({ amount: evt.amount, nick: evt.nick, rule: evt.rule });
      sound.play('cashdrop', { volume: .8 });
      toast({ kind: 'reward', title: 'Fast Fold Cash Drop', body: `${evt.nick} won ${playMoney(evt.amount)}` });
      window.setTimeout(() => setCashDrop(null), 4500);
    } else if (evt.type === 'spin_win') {
      setFxEffect('spin_win');
      setSpinWin(evt);
      sound.play('sngWin');
      setTimeout(() => sound.play('fireworks', { volume: .7 }), 600);
    } else if (evt.type === 'bounty') {
      const wallet = tableAmountKind(stateRef.current);
      const pko = pkoSeatKnockout(evt, wallet, playMoney);
      if (pko) {
        const key = String(pko.winnerId), id = fxId.current++;
        setSeatKnockouts(current => {
          const gain = current[key] ? pkoSeatKnockout(evt, wallet, playMoney, current[key]) : pko;
          return { ...current, [key]: { ...(gain ?? pko), id } };
        });
        window.setTimeout(() => setSeatKnockouts(current => {
          if (current[key]?.id !== id) return current;
          const { [key]: _done, ...rest } = current;
          return rest;
        }), PKO_SEAT_KNOCKOUT_MS);
        sound.play('coin');
      } else {
        const isWhole=wholeChipEvent(stateRef.current,evt);
        const valueLabel=isWhole ? Number(evt.amount).toLocaleString(appLocale()) : playMoney(evt.amount);
        const unitLabel=!isWhole ? '' : evt.chipEconomy ? 'Cash Chips' : 'Play Money';
        if(Number(evt.amount)>0)setBountyReveals(q=>[...q,{id:fxId.current++,winnerNick:evt.winnerNick,bustedNick:evt.bustedNick,amount:evt.amount,valueLabel,unitLabel,mystery:!!evt.mystery,big:!!evt.bigPrize}]);
      }
    } else if (evt.type === 'tourney_payout') {
      if (Number(evt.id) === user?.id) void refreshUser();
      toast({ kind: 'reward', ...finishToast(evt, (n) => finishMoneyText(stateRef.current, evt, n)) });
      sound.play('coin');
      // Any paid place gets the finish presentation with its real place and amount.
      const heroNow = stateRef.current?.players.find((p) => p && !p.empty && p.isMe);
      if (heroNow && String(evt.id) === String(heroNow.id)) {
        setTourneyWin({ ...evt, prize: evt.payout, tableName: stateRef.current?.name || '' });
      }
    } else if (evt.type === 'tourney_win') {
      if (Number(evt.id) === user?.id) void refreshUser();
      if (!evt.ticket) setFxEffect('win_effect');
      // Keep the hero's own paid-place presentation if it is already showing.
      setTourneyWin((prev: any) => (prev && (prev.place > 1 || prev.seatStatus || prev.finish) ? prev : evt));
      sound.play('tournamentWin');
      setTimeout(() => sound.play('fireworks', { volume: .7 }), 600);
    } else if (evt.type === 'reentry_offer') {
      const meNow = stateRef.current?.players.find((p) => p && !p.empty && p.isMe);
      if (String(evt.playerId) === String(user?.id ?? meNow?.id)) setReentry(evt);
    } else if (evt.type === 'rebuy_offer') {
      const meNow = stateRef.current?.players.find((p) => p && !p.empty && p.isMe);
      // GG events sell rebuys through the tournament routes: their prompt is drawn from the
      // seat's own offer in the state, which also survives a refresh. Only the legacy socket
      // reload (cash tables, older formats) uses this dialog.
      if (meNow && Number(evt.playerId) === Number(meNow.id) && stateRef.current?.tournament?.reloadVia !== 'tournament') {
        setRebuyOffer({ min: Number(evt.min) || 0, max: Number(evt.max) || 0, until: Number(evt.until) || 0 });
        setRebuyAmount(Math.max(0, Number(evt.min) || 0));
        setRebuyOpen(true);
        toast({ kind: 'info', title: 'Out of chips', body: `Reload within ~${Math.round((Number(evt.until) - Date.now()) / 1000)}s to join the next hand.` });
      }
    } else if (evt.type === 'cards_shown') {
      const hand = stateRef.current?.handNo ?? -1;
      setShownFx((prev) => ({ hand, seats: { ...(prev.hand === hand ? prev.seats : {}), [evt.seat]: evt.indices || [] } }));
      const meNow = stateRef.current?.players.find((p) => p && !p.empty && p.isMe);
      if (!meNow || Number(evt.playerId) !== Number(meNow.id)) {
        toast({ kind: 'info', title: `${evt.nick} shows`, body: (evt.cards || []).join(' ') });
      }
      sound.play('show', { volume: .5 });
    } else if (evt.type === 'chip_shuffle') {
      startChipShuffle();
    } else if (evt.type === 'rabbit') {
      setRabbit(evt.cards || []);
    } else if (evt.type === 'waitlist_ready') {
      // The banner shows the held seat and its countdown; the stream usually beats this refresh.
      sound.play('turn', { volume: .6 });
      refreshWaitlist();
    } else if (evt.type === 'timebank') {
      sound.play('timebank', { volume: .6 });
      toast({ kind: 'info', title: 'Time Bank Card', body: `+${evt.seconds} seconds` });
    } else if (evt.type === 'sit_out') {
      if (evt.playerId === user?.id) toast({ kind: 'info', title: 'Sitting out', body: `You ran out of time, so you are sitting out. Press "I'm back" to play again.` });
    } else if (evt.type === 'bad_beat_jackpot') {
      sound.play('fireworks', { volume: .8 });
      setBadBeat({ total: evt.total, shares: evt.shares || [] });
      if (badBeatTimer.current) clearTimeout(badBeatTimer.current);
      badBeatTimer.current = setTimeout(() => setBadBeat(null), BAD_BEAT_BANNER_MS);
    } else if (evt.type === 'left_after_hand') {
      if (evt.playerId === user?.id) {
        leftTable.current = true;
        clearSeatedHere(tableId);
        if (evt.exitSummary && !parkedRef.current) { setExitSummary(evt.exitSummary); return; }
        toast({ kind: 'info', title: 'Left the table', body: 'The hand is over: your chips went back to your balance.' });
        if (parkedRef.current) onMove();
        else navigate('/');
      }
    } else if (evt.type === 'sit_out_expired') {
      if (evt.playerId === user?.id) toast({ kind: 'info', title: 'Seat released', body: 'You have been removed from your seat: your sit-out time ran out.' });
    } else if (evt.type === 'blinds_up') {
      sound.play('turn', { volume: .5 });
    } else if (evt.type === 'turn') {
      if (evt.playerId && stateRef.current) {
        const me = stateRef.current.players.find((p) => p.id === evt.playerId);
        if (me?.isMe) sound.play('turn', { volume: .55 });
      }
    } else {
      chatStore.receiveEvent(evt);
    }
  };

  useEffect(() => {
    if (!userKey) return;
    connect();
    return () => {
      if (retry.current) window.clearTimeout(retry.current);
      const ws = wsRef.current;
      wsRef.current = null;
      if (ws) {
        ws.onmessage = null;
        ws.onclose = null;
        // Navigation disconnects a tournament seat. Only the confirmed Leave action forfeits it.
        if (ws.readyState === 1 && !stateRef.current?.tournament && !tableId.startsWith('tourney-')) {
          ws.send(JSON.stringify({ type: 'leave_table', tableId }));
          window.setTimeout(() => ws.close(), 100);
        } else ws.close();
      }
      clearSeatedHere(tableId);
    };
  }, [connect, tableId, userKey]);

  useEffect(() => {
    // Guests have no account, so there are no notes to load (the request would only return 401).
    if (!hasAuthSession()) return;
    const token = getToken();
    fetch('/api/notes', token ? { headers: { authorization: `Bearer ${token}` } } : undefined)
      .then((r) => r.json())
      .then((d) => {
        const m: Record<string, { note: string; color: string }> = {};
        for (const n of d.notes || []) m[n.target] = { note: n.note, color: n.color };
        setNotes(m);
        setNoteLabels(normalizeLabels(d.labels));
      }).catch(() => {});
  }, []);

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(t);
  }, []);



  const me = state?.players.find((p) => p.isMe) || null;
  // Leaving the table (now or after this hand) cashes the stack out: reload the header balance.
  const seated = !!me;
  const wasSeatedRef = useRef(seated);
  useEffect(() => {
    const wasSeated = wasSeatedRef.current;
    wasSeatedRef.current = seated;
    if (wasSeated && !seated) void refreshUser();
  }, [seated, refreshUser]);
  // While seated the seat's Wait for BB is the truth (the switch, Post now, or a server release):
  // the saved join choice follows it, so the next join sends what the switch shows.
  const seatWait = { known: !!me && !observing, wait: !!me?.waitForBlinds };
  useEffect(() => {
    if (!seatWait.known) return;
    if (seatWait.wait !== joinWaitRef.current) changeJoinWait(seatWait.wait);
  }, [seatWait.known, seatWait.wait]);
  // Native Take Seat: only an unseated viewer at a cash table can reserve an empty seat.
  const canTakeSeat = !me && !!state && !state.tournament && !state.spin;
  const waitsForMe = canTakeSeat && ready && waitsForPlayer(state);
  // A successful reload makes the bust offer stale.
  useEffect(() => { if ((me?.stack || 0) > 0) setRebuyOffer(null); }, [me?.stack]);
  const myTurn = ready && !leaving && !!(state && me && state.actor === me.id);
  useEffect(() => { if (myTurn) setOptionsOpen(false); }, [myTurn]);
  const tbUsed = (state?.timeBankUsed || []).includes(Number(me?.id));
  const tbCards = me?.timeBankCards ?? 0;
  const tbOfferedRef = useRef(false);
  const betCtx: BetContext = {
    pot: state?.pot || 0, currentBet: state?.currentBet || 0, minRaise: state?.minRaise || 0, bb: state?.bb || 0,
    myBet: me?.bet || 0, myStack: me?.stack || 0, maxRaiseTo: state?.maxRaiseTo || 0, raiseLocked: !!state?.raiseLocked, street: state?.street || 'idle',
  };
  const { toCall, minTo, maxTo, allInTo, canRaise } = betLimits(betCtx);
  const organizerChips = state?.walletKind === 'organizer_chips';
  const [ticketBusy, setTicketBusy] = useState(false);
  const ticketKeys = useRef(new Map<string, string>());
  // Organizer Cash Chips and tournament stacks are whole integers; legacy play money remains cents.
  const displayUnit = state?.tournament || organizerChips ? 1 : 100;
  const chipStep = state?.tournament || organizerChips ? 1 : Math.min(100, state?.sb || 100);
  const betStep = organizerChips ? 1 : betUnitOf(bettingOptions, state?.sb || 0, state?.bb || 0);
  // Native live piles: with a side pot the main pile shows only the main pot.
  const livePots = state?.pots || [];
  const runPot = runPlan && state?.street === 'ended' && state.result?.byBoard
    ? payoutShares(state.result.byBoard.slice(shownRunAwards.hand === state.handNo ? shownRunAwards.count : 0).flat()).reduce((sum, winner) => sum + winner.amount, 0) : null;
  const potColumns = potChipLayout(runPot ?? (livePots.length > 1 ? livePots[0] : state?.pot || 0), state?.bb || 1);
  const startChipShuffle = useCallback(() => {
    if (!chipShuffleOn) return;
    if (chipShuffleTimer.current) window.clearInterval(chipShuffleTimer.current);
    let frame = SHUFFLE_START_FRAME;
    setChipShuffle({ frame, key: Date.now() });
    sound.play('shuffleUp', { volume: .55 });
    chipShuffleTimer.current = window.setInterval(() => {
      frame += 1;
      if (frame === 143) sound.play('shuffleCombine', { volume: .55 });
      if (frame >= SHUFFLE_END_FRAME) {
        if (chipShuffleTimer.current) window.clearInterval(chipShuffleTimer.current);
        chipShuffleTimer.current = null;
        sound.play('shuffleOther', { volume: .5 });
        window.setTimeout(() => setChipShuffle(null), 200);
        return;
      }
      setChipShuffle({ frame, key: frame });
    }, 10);
  }, [chipShuffleOn]);

  // The native shuffle can be scrubbed with the wheel; the auto-play stops and
  // the art fades out after a short idle.
  const onShuffleWheel = (e: React.WheelEvent) => {
    if (!chipShuffle) return;
    if ((e.target as HTMLElement).closest('.action-bar, .table-menu')) return;
    if (chipShuffleTimer.current) { window.clearInterval(chipShuffleTimer.current); chipShuffleTimer.current = null; }
    if (chipShuffleIdle.current) window.clearTimeout(chipShuffleIdle.current);
    setChipShuffle((cur) => {
      const base = cur?.frame ?? SHUFFLE_START_FRAME;
      const frame = shuffleScrubFrame(base, e.deltaY);
      if (frame !== base) {
        sound.play(frame >= 143 && base < 143 ? 'shuffleCombine' : 'shuffleUp', { volume: .45 });
      }
      chipShuffleIdle.current = window.setTimeout(() => {
        setChipShuffle(null);
        sound.play('shuffleOther', { volume: .5 });
      }, frame >= SHUFFLE_END_FRAME ? 300 : 2800);
      return { frame, key: Date.now() };
    });
  };
  const nudgeBet = (direction: number) => setRaiseTo((v) => Math.max(minTo, Math.min(maxTo, v + direction * betStep)));
  const roundUnit = shortcutRoundUnit(bettingOptions, state?.sb || 0);
  const odds = myTurn ? potOdds(state?.pot || 0, toCall) : null;
  const sittingOut = !!me?.sittingOut;
  // Sat down while a hand is running: without a word the table looks stuck until the next deal.
  const waitsForNextHand = !!me && !me.inHand && !sittingOut && !me.waitingForBigBlind && (me.stack || 0) > 0
    && !!state && !state.tournament && !state.spin && !['idle', 'ended'].includes(state.street);
  const sitOutNext = !!me?.sitOutNext;
  const canRabbit = !!me?.inHand && state?.street === 'ended' && (state?.board?.length || 0) < 5;
  const facingShove = !!state?.players.some((p) => !p.empty && !p.isMe && p.allIn && !p.folded);
  const canPreAct = !!(state && me && !myTurn && me.inHand && !me.folded && !me.allIn && !sittingOut && ready && !leaving
    && ['preflop', 'flop', 'turn', 'river'].includes(state.street) && !state.allInOrFold);

  useEffect(() => { setPreAction(null); }, [state?.handNo, connected]);
  // A queued call is only valid for the price it was queued at.
  useEffect(() => {
    if (preAction && !keepPreAction(preAction, toCall)) setPreAction(null);
  }, [toCall, preAction]);
  // Fold to any bet stays armed after a free check, for the rest of the hand.
  useEffect(() => {
    if (!myTurn || !preAction) return;
    const { action, next } = resolvePreAction(preAction, toCall);
    if (action) act(action);
    setPreAction(next);
  }, [myTurn]);

  useEffect(() => {
    if (myTurn) setRaiseTo((prev) => (prev >= minTo && prev <= maxTo ? prev : Math.min(maxTo, minTo)));
    else setRaiseTo(minTo);
  }, [myTurn, minTo, maxTo, state?.handNo]);

  // A confirmation is only valid for the exact moment it was raised on.
  useEffect(() => { setPendingBet(null); }, [state?.handNo, state?.street, myTurn, raiseTo]);

  const send = (msg: any) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === 1) ws.send(JSON.stringify({ ...msg, tableId }));
  };

  // Stable chat callbacks keep the memoised chat panel from re-rendering with the table.
  const sendChat = useCallback((message: string) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'chat', message, tableId }));
  }, [tableId]);
  const sendReaction = useCallback((id: ReactionId) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'reaction', id, tableId }));
  }, [tableId]);
  const muteChatLine = useCallback((line: ChatLine) => {
    chatStore.mute(line.userId);
    // The host's mute is the table mute (table_mutes); anyone else hides the player locally.
    if (user && stateRef.current?.ownerId === user.id) {
      api.muteHostPlayer(tableId, line.userId, true)
        .then(() => setMutes((xs) => (xs.includes(line.userId) ? xs : [...xs, line.userId])))
        .catch((e: any) => toast({ kind: 'error', title: 'Could not mute', body: e?.message || 'Try again' }));
    }
    toast({ kind: 'info', title: 'Player muted', body: `${line.nick}'s chat and reactions are hidden.` });
  }, [chatStore, tableId, toast, user]);
  const reportChatLine = useCallback((line: ChatLine) => {
    setChatReport(line);
    setReportOpen(true);
  }, []);
  const closeReport = () => { setReportOpen(false); setChatReport(null); };

  const act = (action: string, amount = 0) => {
    if (!myTurn || !state || wsRef.current?.readyState !== WebSocket.OPEN) return;
    const voices: Record<string, string> = { fold: 'voiceFold', check: 'voiceCheck', call: 'voiceCall', raise: 'voiceRaise', bet: 'voiceBet', allin: 'voiceAllIn' };
    const voice = voices[action];
    if (voice) setTimeout(() => sound.play(voice as any, { volume: .6 }), 120);
    // Stamp the turn these controls rendered, even if a newer socket frame is waiting for React.
    send({ type: 'action', action, amount, handNo: state.handNo, turnNo: state.turnNo });
  };

  // "Always confirm" turns every bet into a two-step action; off, it fires at once.
  const requestBet = (action: 'raise' | 'allin', rawAmount: number) => {
    // A typed amount may still be below the minimum raise; never send it that way.
    const amount = action === 'raise' ? Math.max(minTo, Math.min(maxTo, rawAmount)) : rawAmount;
    if (!state || state.turnNo == null) return;
    if (confirmBets) setPendingBet({ action, amount, handNo: state.handNo, turnNo: state.turnNo });
    else act(action, amount);
  };

  // Every seat request carries the rake the player was shown, so the server never seats them above it.
  const seatTerms = () => {
    const terms = shownRakeTerms(shownNotice, quotedRake);
    return terms ? { quotedRake: terms } : {};
  };

  const sitIn = () => {
    send({ type: 'join_table', buyin: state?.minBuyin || buyin || 0, observe: false, waitForBlinds: joinWaitRef.current, ...seatTerms() });
  };

  const doRebuy = () => {
    // One key per dialog submission plus the pending total and top-up version it saw: a resent
    // or stale message can neither debit the wallet twice nor stack a second pending top-up.
    send({
      type: 'rebuy', amount: rebuyAmount, idempotencyKey: rebuyKey.current || crypto.randomUUID(),
      basePending: me?.pendingTopUp || 0, topUpVersion: me?.topUpVersion || 0,
    });
    setRebuyOpen(false);
    setRebuyOffer(null);
    sound.play('coin');
  };

  const stopWatching = () => {
    if (openedByAnotherWindow()) { leave(); return; }
    const id = state?.tournament?.id;
    navigate(id ? '/tournaments?id=' + encodeURIComponent(id) : '/?play=1');
  };
  const browse = (destination: string) => {
    setMenuOpen(false);
    if (me && !observing) onBrowse(destination);
    else navigate(destination);
  };

  const leave = async () => {
    const ws = wsRef.current;
    if (!ready || leaving || ws?.readyState !== WebSocket.OPEN) return;
    let receivedSummary: ExitReceipt | null = null;
    setLeaving(true);
    const confirmed = await new Promise<boolean>(resolve => {
      const finish = (ok: boolean) => {
        window.clearTimeout(timer);
        ws.removeEventListener('message', receive);
        ws.removeEventListener('close', interrupted);
        resolve(ok);
      };
      const interrupted = () => finish(false);
      const receive = (event: MessageEvent) => {
        let msg;
        try { msg = JSON.parse(event.data); } catch { return; }
        if (msg.type === 'table_left' && msg.tableId === tableId) { receivedSummary = msg.exitSummary || null; finish(true); }
      };
      const timer = window.setTimeout(() => { finish(false); ws.close(); }, LEAVE_TIMEOUT_MS);
      ws.addEventListener('message', receive);
      ws.addEventListener('close', interrupted);
      ws.send(JSON.stringify({ type: 'leave_table', tableId, acknowledge: true }));
    });
    setLeaving(false);
    if (wsRef.current !== ws) return;
    if (!confirmed) {
      toast({ kind: 'error', title: 'Exit not confirmed', body: 'Check your seat after reconnecting.' });
      return;
    }
    everJoined.current = false;
    leftTable.current = true;
    clearSeatedHere(tableId);
    sound.play('click');
    if (receivedSummary && !parkedRef.current) { setExitSummary(receivedSummary); return; }
    if (parkedRef.current) return onMove();
    // A table in its own window closes with the seat; the lobby window it came from is still open.
    if (openedByAnotherWindow()) window.close();
    // The lobby window stays open: table windows opened from it are its children and close with it.
    else navigate('/');
  };

  /**
   * The window's close button: a seated player confirms leaving first. Anyone else closes a table in
   * its own window, and goes back to the lobby in the lobby window, as Leave does: table windows
   * opened from the lobby window are its children and would close with it.
   */
  const closeWindow = () => {
    if (me && !observing) setConfirmLeave(true);
    else if (openedByAnotherWindow()) desktopWindow()?.close?.();
    else navigate('/');
  };

  // The desktop app brings this window to the front when the player must act on it. A table that
  // lost its connection cannot take an action and its last state may be out of date, so it stops asking.
  const needsPlayer = myTurn && connected && stateIsCurrent;
  useEffect(() => {
    reportTableTurn(needsPlayer);
    return () => { if (needsPlayer) reportTableTurn(false); };
  }, [needsPlayer]);
  useEffect(() => {
    if (!minimized || !needsPlayer || observing) return;
    onTurn(tableId, state?.name || tableId);
    return () => onTurn(tableId, null);
  }, [minimized, needsPlayer, observing, onTurn, tableId, state?.name]);
  useEffect(() => {
    // Never unmount a different foreground table to interrupt another hand.
    if (!minimized || !needsPlayer || observing || route.startsWith('/table/')) return;
    const timer = window.setTimeout(() => navigate('/table/' + tableId + '?resume=1'), 0);
    return () => window.clearTimeout(timer);
  }, [minimized, needsPlayer, observing, tableId, navigate, route]);

  useEffect(() => {
    if (minimized) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      // Chat and nickname fields keep their own Enter; the bet amount is fair game.
      const typing = tag === 'TEXTAREA' || tag === 'SELECT'
        || (tag === 'INPUT' && (target as HTMLInputElement).type !== 'number');
      if (e.key === 'Escape') { setPendingBet(null); setMenuOpen(false); setConfirmLeave(false); if (squeezing) setSqueezing(false); return; }
      if (typing || squeezing) return;
      if (e.key === 'Enter') {
        // Enter is the native bet key, including while the amount field has focus.
        const request = pendingBet
          ? { action: pendingBet.action, amount: pendingBet.amount, confirm: false }
          : enterBetRequest({ myTurn, canRaise, raiseTo, allInTo, confirm: confirmBets, allInOrFold: !!state?.allInOrFold });
        if (!request) return;
        e.preventDefault();
        if (!state || state.turnNo == null) return;
        if (request.confirm) setPendingBet({ action: request.action, amount: request.amount, handNo: state.handNo, turnNo: state.turnNo });
        else act(request.action, request.amount);
        return;
      }
      const action = resolveHotkey(hotkeyMap, hotkeyPrefs, comboFromEvent(e));
      if (!action) return;
      // Functions and options work any time; table actions only on your turn.
      const anyTime = hotkeyAnyTimeRef.current[action];
      if (anyTime) { e.preventDefault(); anyTime(); return; }
      if (!myTurn) return;
      e.preventDefault();
      if (action === 'fold') act('fold');
      else if (action === 'check') { if (!state?.allInOrFold) act(toCall > 0 ? 'call' : 'check'); }
      else if (action === 'raise') { if (!state?.allInOrFold && canRaise) requestBet(raiseTo >= allInTo ? 'allin' : 'raise', raiseTo); }
      else if (action === 'allin') requestBet('allin', allInTo);
      else if (action.startsWith('preset')) hotkeyPresetRef.current(Number(action.slice(6)) - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [minimized, hotkeyPrefs, hotkeyMap, myTurn, toCall, raiseTo, maxTo, canRaise, allInTo, pendingBet, confirmBets, squeezing, state?.allInOrFold, act, requestBet]);

  // Keep the chat dock above the action bar however tall it grows (sit-out row, run-it choice, straddle).
  useEffect(() => {
    const el = actionBarRef.current;
    const host = el?.parentElement;
    if (!el || !host || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => host.style.setProperty('--action-bar-h', `${el.offsetHeight}px`));
    ro.observe(el);
    return () => { ro.disconnect(); host.style.removeProperty('--action-bar-h'); };
  }, [observing]);

  // Mouse wheel changes the bet by the chosen unit, in the chosen direction.
  useEffect(() => {
    const el = actionBarRef.current;
    if (!el) return;
    const onWheel = (ev: WheelEvent) => {
      if (!ev.deltaY || !myTurn || !canRaise) return;
      const target = ev.target as HTMLElement | null;
      if (!target?.closest('.quick-bets, .bet-slider, .bet-stepper')) return;
      ev.preventDefault();
      const up = ev.deltaY < 0;
      const increase = bettingOptions.wheelUp === 'increase' ? up : !up;
      setRaiseTo((v) => Math.max(minTo, Math.min(maxTo, v + (increase ? betStep : -betStep))));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [myTurn, canRaise, minTo, maxTo, betStep, bettingOptions.wheelUp]);

  const seatPosOf = (seat: number): [number, number] => {
    const n = stateRef.current?.seats || 6;
    const base = mySeatRef.current ?? 0;
    const rel = (seat - base + n) % n;
    const lay = layoutRef.current;
    const p = lay[rel % lay.length] || [50, 50];
    return [p[0], p[1]];
  };

  // Native seat badge: each player's VPIP % at this table, refreshed once per hand.
  const [seatVpip, setSeatVpip] = useState<Record<string, number>>({});
  const hasSeatedPlayers = Boolean(state?.players?.some((p) => !p.empty));
  // Card, chip and voice cues are fetched as the table opens, so the first deal is not silent.
  useEffect(() => { sound.warm('table'); }, []);
  const isSpin = Boolean(state?.spin);
  useEffect(() => { if (isSpin) sound.warm('spin'); }, [isSpin]);
  const vpipHand = state?.street === 'ended' ? state?.handNo : (state?.handNo ?? 0) - 1;
  useEffect(() => {
    if (!tableId || !hasSeatedPlayers) return;
    const controller = new AbortController();
    fetch(`/api/tables/${encodeURIComponent(tableId)}/vpip`, { headers: { authorization: `Bearer ${getToken()}` }, signal: controller.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d?.vpip) setSeatVpip(withPlayedVpip(d.vpip)); })
      .catch(() => { /* badge keeps its last value; the table works without it */ });
    return () => controller.abort();
  }, [tableId, vpipHand, hasSeatedPlayers]);

  const narrowScreen = useNarrowScreen();
  const stage = useTableStage(tableRef, user ? observing : null, roomBg === 'featured' ? EMERALD_RAIL_RATIO : undefined);
  const layout = seatLayout(state?.seats || 6, stage.mode);
  /** Px the dealer disc steps up or down so it never covers a board card (measured, see placeDealerButton.ts). */
  const [dealerShift, setDealerShift] = useState(0);
  layoutRef.current = layout;
  stageModeRef.current = stage.mode;
  // Shown cards rest on the felt in front of their player and cover nothing, and the dealer disc stays off the
  // board: measure the table after layout,
  // whatever the seat count or screen, and again when the board or pot (also measured) change.
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    // The dealer disc steps off the board first: shown cards then avoid it where it ends up.
    const place = () => { setDealerShift(placeDealerButton(el)); placeShownCards(el); };
    // A desktop table first fits a hand run several times between the seats, then steps every bet and
    // marker off the pot and the board, so the shown cards settle around where those end up. The dealer
    // disc takes its step off the board before its sideways step off the pot label is measured.
    const settle = (seatsResized = false) => {
      if (stage.mode === 'wide' && stage.desktop && !stage.compact) {
        placeRunBoards(el, `${state?.handNo}:${stage.width}x${stage.height}`, seatsResized);
        placeDealerButton(el);
        placeMarkers(el);
      } else clearMarkers(el);
      place();
    };
    settle();
    // Seats ease their scale over 200 ms when the screen changes shape: place again once they settle.
    const settled = (e: TransitionEvent) => { if (e.propertyName === 'transform' && (e.target as Element).closest('.seat')) settle(true); };
    el.addEventListener('transitionend', settled);
    // Board cards deal in with an animation: the dealer disc is checked again where they come to rest.
    const dealt = (e: AnimationEvent) => { if ((e.target as Element).closest('.table-center')) settle(); };
    el.addEventListener('animationend', dealt);
    return () => { el.removeEventListener('transitionend', settled); el.removeEventListener('animationend', dealt); };
  }, [shownFx, state?.handNo, state?.players, state?.board, state?.boards, state?.pot, state?.button, stage]);
  /** Px from a seat toward the felt centre for its bet, dealer disc and blind marker. On a phone
   *  your bet and dealer disc go further out, past the cards held over your portrait in the corner,
   *  and your blind marker steps right of the cards. */
  // On a knockout table each seat has a bounty plaque over its avatar; the phone's dealer disc
  // steps further in and less to the side so it does not cover the plaque.
  const knockoutSeats = !!state?.players?.some((p) => Number(p.bounty) > 0);
  const reach = stage.mode === 'portrait'
    ? { bet: 74, heroBet: 128, heroBetSide: 0, dealer: knockoutSeats ? 84 : 48, dealerSide: knockoutSeats ? 8 : 40, blind: 50, heroBlind: 50, blindSide: -34, heroDealer: 100, heroDealerSide: -40, heroBlindSide: 86 }
    : stage.short && !stage.fitted
      ? { bet: 54, heroBet: 54, heroBetSide: 0, dealer: 40, heroDealer: 40, dealerSide: 34, blind: 34, heroBlind: 34, blindSide: -30, heroDealerSide: 34, heroBlindSide: -30 }
      : !stage.desktop || stage.compact ? { ...SEAT_MARKERS, ...PLAIN_HERO_MARKERS }
      : { ...scaledReach(SEAT_MARKERS, stage.fitted ? stage.seatScale : 1), ...heroMarkers(heroHandHalf(me?.cards?.length || 2) * stage.seatScale, stage.seatScale, stage.centerScale) };
  /** Your cards are large on a phone, so markers at your seat step out to either side of them. */
  const markerSide = (seat: number, side: number, heroSide: number) => (me?.seat === seat ? heroSide : side);
  const seatPos = (seat: number) => {
    const n = state?.seats || 6;
    const base = mySeatRef.current ?? 0;
    const rel = (seat - base + n) % n;
    return layout[rel % layout.length] || [50, 50];
  };

  const chip = (v: number | undefined | null) => state?.tournament || organizerChips ? Math.round(v || 0).toLocaleString(appLocale()) : state?.spin ? spinTableChips(v, state.spin.chipUnit) : playMoney(v || 0);
  chipRef.current = chip;
  // Chips/BB display applies to stacks, bets, pots and the bet controls; amounts sent stay in chips.
  const amountOpts = { mode: stackMode, bb: state?.bb || 0, tournament: !!state?.tournament, chipUnit: state?.spin?.chipUnit };
  const amt = (v: number | undefined | null) => amountLabel(Number(v || 0), { ...amountOpts, formatChips: chip });
  const stackLabel = amt;
  const betUnit = betInputUnit(amountOpts);
  const cycleStackMode = () => {
    const next: StackMode = stackMode === 'bb' ? 'chips' : 'bb';
    saveSettings({ 'ggpoker.stackMode': next }).catch((error) => console.warn('Chip display not synced to the account', error));
  };
  const toggleHotkeys = () => {
    const on = !hotkeyPrefs.enabled;
    saveSettings({ [HOTKEYS_ENABLED_KEY]: on ? '1' : '0' }).catch((error) => console.warn('Hotkey switch not synced to the account', error));
    toast({ kind: 'info', title: on ? 'Hotkeys on' : 'Hotkeys off' });
  };
  const myCards = me?.cards?.filter((c) => c !== '??') || [];
  const focusedRun = shownRunAwards.hand === state?.handNo && shownRunAwards.count > 0
    ? shownRunAwards.count - 1
    : finishedRunBoards.hand === state?.handNo ? finishedRunBoards.count - 1 : -1;
  const winnerFocus = state && state.street === 'ended'
    ? (state.boards?.length || 0) > 1
      ? boardShowdownFocus(state.result, state.boards!, focusedRun, state.game)
      : focusReady ? showdownFocus(state.result, state.board, state.game) : null
    : null;
  const handInfo = state && heroHoldsHand(me) && myCards.length >= 2 && state.board.length >= 3 ? bestHand(myCards, state.board, ['omaha', 'omaha5', 'omaha6', 'rushplo'].includes(state.game), state.game === 'shortdeck') : null;
  // Pocket pair / suited / offsuit describe a two-card hand only; Omaha hands have no such label.
  const holeLabel = myCards.length === 2 ? describeHole(myCards) : '';
  // After the hand (native ShowMuck) anyone dealt in, folded or not, picks cards to show once.
  const isHost = !!user && state?.ownerId != null && state.ownerId === user.id;
  const canShowCards = canShowHand(me, state?.street, observing);
  const canMarkCards = canMarkShowAtEnd(me, state?.street, observing);
  const marks = me?.showAtEnd || [];
  const showCards = (indices: number[]) => {
    if (!indices.length) return;
    send({ type: 'show_cards', cards: indices });
  };
  const presetOpening = state?.board.length === 0 && (state?.currentBet || 0) <= (state?.bb || 0);
  const presetValues = presetOpening ? betPrefs.opening : betPrefs.normal;
  hotkeyPresetRef.current = (index: number) => {
    const value = presetValues[index];
    if (!state || value == null || !canRaise) return;
    setRaiseTo(betTarget(value, presetOpening, { pot: state.pot, currentBet: state.currentBet, bb: state.bb }, toCall, minTo, maxTo, roundUnit));
  };
  hotkeyAnyTimeRef.current = {
    timebank: () => { if (tbOfferedRef.current) send({ type: 'timebank' }); },
    sitout: () => { if (me) send({ type: 'sit_out', value: !(sittingOut || sitOutNext) }); },
    history: () => browse('/hand-history'),
    toggleUnits: () => cycleStackMode(),
    showAll: () => { if (canShowCards) showCards((me?.cards || []).map((_, i) => i)); },
    showLeft: () => { if (canShowCards) showCards(showCardIndices('showLeft', me?.cards?.length || 0)); },
    showRight: () => { if (canShowCards) showCards(showCardIndices('showRight', me?.cards?.length || 0)); },
    addChips: () => openAddChips(),
  };
  useEffect(() => { setRabbit([]); setShowdownReveals({}); }, [state?.handNo]);
  useEffect(() => () => {
    if (chipShuffleTimer.current) window.clearInterval(chipShuffleTimer.current);
    if (chipShuffleIdle.current) window.clearTimeout(chipShuffleIdle.current);
    if (badBeatTimer.current) clearTimeout(badBeatTimer.current);
  }, []);

  // Card squeeze: skip the hand already in progress when the page connects,
  // then peel every fresh deal while the preference is on.
  useEffect(() => {
    if (!state) return;
    if (firstStateRef.current) { firstStateRef.current = false; squeezeHandRef.current = state.handNo; return; }
    if (!squeezeEnabled || observing || !me?.inHand || me.folded || me.sittingOut) return;
    if (state.street !== 'preflop') return;
    if (!['holdem', 'omaha', 'omaha5', 'omaha6'].includes(state.game)) return;
    if (squeezeHandRef.current === state.handNo) return;
    const cards = (me.cards || []).filter((c) => c !== '??');
    if (![2, 4, 5, 6].includes(cards.length) || cards.length !== (me.cards || []).length) return;
    squeezeHandRef.current = state.handNo;
    setSqueezing(true);
  }, [state?.handNo, state?.street, state?.game, observing, squeezeEnabled, me?.inHand, me?.folded, me?.sittingOut, me?.cards?.length]);

  useEffect(() => {
    if (!me?.inHand || me.folded || me.sittingOut || state?.street === 'ended') setSqueezing(false);
  }, [me?.inHand, me?.folded, me?.sittingOut, state?.street, state?.handNo]);

  useEffect(() => {
    const was = wasSqueezingRef.current;
    wasSqueezingRef.current = squeezing;
    if (!squeezing && was) setSqueezeSettling(true);
  }, [squeezing]);
  // The timer has its own effect so a re-run (React StrictMode) arms it again instead of leaving the bar locked.
  useEffect(() => {
    if (!squeezeSettling) return;
    const t = window.setTimeout(() => setSqueezeSettling(false), SQUEEZE_SETTLE_MS);
    return () => window.clearTimeout(t);
  }, [squeezeSettling]);

  useEffect(() => {
    if (!squeezing) return;
    const host = squeezeHostRef.current;
    const cards = (me?.cards || []).filter((c) => c !== '??');
    if (!host || ![2, 4, 5, 6].includes(cards.length)) { setSqueezing(false); return; }
    let cancelled = false;
    let dispose: (() => void) | undefined;
    const mount = (enabled: boolean) => {
      if (!cancelled) dispose = createSqueezePanel(host, cards, () => setSqueezing(false), () => sound.play('deal', { volume: .5 }), enabled, () => host.closest('.table-screen')?.querySelector<HTMLElement>('.seat.me .cards') ?? null);
    };
    if (cards.length === 2) {
      squeezePluginApi.access(tableId).then(({ access }) => {
        if (!cancelled && !access.allowed) { setSqueezeAccess({ table: tableId, allowed: false }); setSqueezing(false); return; }
        mount(access.allowed);
      }).catch(() => { if (!cancelled) setSqueezing(false); });
    } else mount(false);
    return () => { cancelled = true; dispose?.(); };
  }, [squeezing, tableId, user?.id, state?.handNo]);

  useEffect(() => {
    if (state?.spin && state.handNo === 1 && !spinIntroSeen.current) {
      spinIntroSeen.current = true;
      setFxEffect('spin_intro');
    }
  }, [state?.spin, state?.handNo]);

  useEffect(() => {
    if (!state?.handNo) return;
    setSqueeze(true);
    const id = window.setTimeout(() => setSqueeze(false), 700);
    return () => window.clearTimeout(id);
  }, [state?.handNo]);

  useEffect(() => {
    if ((!autoRebuy && !autoTopup) || !me || !state || observing) return;
    if (state.tournament || state.spin) return;
    // Between hands: once a hand has ended the seat is still flagged in it until the next
    // deal, so the end of the hand counts as between hands (the server accepts it then).
    const betweenHands = state.street === 'ended' || state.street === 'idle' || !me.inHand;
    if (!betweenHands) { autoRebuyPending.current = false; return; }
    const min = state.minBuyin || state.bb * 20;
    const max = state.maxBuyin || Math.max(min, state.bb * 100);
    const trigger = autoTopup ? max * Math.max(0, Math.min(100, topupTrigger)) / 100 : state.bb * 10;
    const target = autoTopup ? max * Math.max(0, Math.min(100, topupTarget)) / 100 : Math.max(min, state.bb * 20);
    const amount = autoTopUpAmount({ stack: (me.stack || 0) + (me.pendingTopUp || 0), trigger, target, min, max });
    if (amount > 0 && !autoRebuyPending.current) {
      autoRebuyPending.current = true;
      // One automatic top-up per hand: a resend for the same hand is the same request.
      send({ type: 'rebuy', amount, idempotencyKey: `auto-${state.handNo ?? 0}-${amount}`, basePending: me.pendingTopUp || 0, topUpVersion: me.topUpVersion || 0 });
    }
  }, [autoRebuy, autoTopup, topupTrigger, topupTarget, me?.stack, me?.inHand, state?.street, state?.handNo, state?.minBuyin, state?.maxBuyin, state?.bb]);

  const openNote = (p: PlayerState) => {
    if (!p.nick) return;
    setPlayerProfile(null); setFriendAdded(false);
    if (p.id && !p.isBot) api.userProfile(Number(p.id)).then(setPlayerProfile).catch(() => {});
    const existing = notes[p.nick];
    setNoteTarget(p);
    setNoteText(existing?.note || '');
    setNoteColor(existing?.color || DEFAULT_NOTE_COLOR);
  };

  const saveNote = async () => {
    if (!noteTarget?.nick) return;
    try {
      await fetch('/api/notes', {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${getToken()}` },
        // The server stores the note by account id (bots by nick); the nick is the fallback.
        body: JSON.stringify({
          target: noteTarget.nick, targetId: noteTarget.isBot ? undefined : noteTarget.id, tableId,
          note: noteText, color: noteColor,
        }),
      });
      setNotes((prev) => {
        const next = { ...prev };
        if (!noteText.trim()) delete next[noteTarget.nick!];
        else next[noteTarget.nick!] = { note: noteText, color: noteColor };
        return next;
      });
      setNoteTarget(null);
      sound.play('click');
      toast({ kind: 'success', title: 'Note saved', body: noteTarget.nick });
    } catch (e: any) { toast({ kind: 'error', title: 'Note', body: e.message }); }
  };

  // Compare against the server's clock so a skewed local clock cannot distort the timer.
  const serverNow = now + clockOffset.current;
  const reservation = state?.id === tableId && activeReservation(state.players, serverNow);
  // GG rebuy and add-on prompts come from the server's own state for this seat, so a refresh, a
  // second tab or a reconnect shows the same offer, and it closes when the offer ends.
  const ggReloads = state?.tournament?.reloadVia === 'tournament' && !!me && !observing && !!user;
  const ggRebuyUntil = ggReloads ? activeRebuyOffer({
    offerUntil: Number(me?.rebuyOfferUntil) || 0, stack: (Number(me?.stack) || 0) + (Number(me?.pendingChips) || 0),
    declinedUntil: rebuyDeclined, now: serverNow, rebuyOpen: !!state?.tournament?.rebuyOpen,
  }) : 0;
  const addonBreakUntil = Number(state?.tournament?.breakUntil) || 0;
  const addonKey = ggReloads && state?.tournament?.id && addonBreakUntil ? addonAnswerKey(user!.id, state.tournament.id, addonBreakUntil) : '';
  let addonAnswered = !!addonKey && addonAnswers.includes(addonKey);
  if (addonKey && !addonAnswered) { try { addonAnswered = localStorage.getItem(addonKey) === '1'; } catch { /* storage off */ } }
  const ggAddonBreak = ggReloads && shouldOfferAddon({
    addonOpen: !!state?.tournament?.addonOpen, addonTaken: !!me?.addonTaken,
    stack: (Number(me?.stack) || 0) + (Number(me?.pendingChips) || 0),
    breakUntil: addonBreakUntil || null, now: serverNow, answered: addonAnswered,
  }) ? addonBreakUntil : 0;
  const answerAddon = () => {
    try { if (addonKey) localStorage.setItem(addonKey, '1'); } catch { /* storage off */ }
    if (addonKey) setAddonAnswers((keys) => keys.includes(addonKey) ? keys : [...keys, addonKey]);
  };
  const straddleModel = straddlePrompt(state?.straddleAsk, serverNow);
  const runModel = runChoice(state?.runAsk, serverNow);
  const othersChoosingRuns = !runModel && !!state?.runRoundEndsAt;
  const sitOutText = me?.sittingOut ? sitOutClock(me.sitOutEndsAt, serverNow) : null;
  const timerPct = state && state.actor ? Math.max(0, Math.min(1, (state.actionEndsAt - serverNow) / (state.actionTimeMs || DEFAULT_ACTION_TIME_MS))) : 0;
  const clockSeconds = state?.actor ? Math.max(0, Math.ceil((state.actionEndsAt - serverNow) / 1000)) : null;
  // Native: the Time bank button and hotkey exist only in the final ten seconds of your turn.
  const tbOffered = timeBankOffered({ myTurn, secondsLeft: clockSeconds, used: tbUsed });
  // Never let the card squeeze sit on the action bar while the player's own clock runs low.
  const squeezeMustYield = squeezing && squeezeShouldYield({ myTurn, secondsLeft: clockSeconds });
  useEffect(() => { if (squeezeMustYield) setSqueezing(false); }, [squeezeMustYield]);
  tbOfferedRef.current = tbOffered;
  // Featured final table: the player's chess clock stands where the Time bank button is.
  const myChessClock = state?.chessClock && String(state.chessClock.playerId) === String(me?.id) ? state.chessClock : null;
  const chessLeftMs = chessClockLeftMs({ clockMs: me?.chessClockMs, running: myChessClock, now: serverNow });
  const timeBankControl = chessLeftMs != null
    ? <span className={'tb-btn chess-clock' + (myChessClock ? ' running' : '')} role="timer" aria-label={`Chess clock, ${clockLabel(chessLeftMs)} left`} data-tip="Chess clock"><span className="tb-label">⏱ Clock</span> <b className="tb-cards">{clockLabel(chessLeftMs)}</b></span>
    : <button className={'tb-btn' + (tbUsed ? ' used' : '')} disabled={!tbOffered} style={tbOffered || tbUsed ? undefined : { visibility: 'hidden' }} onClick={() => send({ type: 'timebank' })} data-tip={`Time bank +${TB_CARD_SECONDS}s`} aria-label={`Time bank, +${TB_CARD_SECONDS} seconds`}><span className="tb-label">⏱ {tbUsed && !tbCards ? 'No cards' : tbUsed ? 'Used' : 'Time bank'}</span> <b className="tb-cards">×{tbCards}</b></button>;
  // Add Chips (REA F14): max = min(table max - stack - pending, wallet); min clamped to max, 0 allowed.
  const myPending = me?.pendingTopUp || 0;
  const chipsEditable = !!me && !state?.tournament && !state?.spin;
  const addLimits = addChipsLimits({
    stack: me?.stack || 0, pending: myPending, minBuyin: state?.minBuyin || 0, maxBuyin: state?.maxBuyin || 0, balance: user?.balance ?? 0,
  });
  const rebuyMax = addLimits.max;
  const rebuyMin = addLimits.min;
  // A bust offer only narrows the range; the wallet still caps it.
  const rebuyFloor = rebuyOffer ? Math.min(rebuyMax, Math.max(rebuyMin, rebuyOffer.min)) : rebuyMin;
  const rebuyCeil = rebuyOffer ? Math.max(rebuyFloor, Math.min(rebuyMax, rebuyOffer.max)) : rebuyMax;
  const chipButtons = chipControls({ editable: chipsEditable, stack: me?.stack || 0, pending: myPending, maxBuyin: state?.maxBuyin || 0 });
  const canAddChips = chipButtons.addChips;
  const cancelPending = () => { send({ type: 'cancel_topup' }); setRebuyOpen(false); };
  // Remove Chips (REA F15): between hands only, down to the table minimum buy-in.
  const meLive = !!me?.inHand && !me?.folded && state?.street !== 'ended' && state?.street !== 'idle';
  const removeMax = removeChipsLimits({ stack: me?.stack || 0, minBuyin: state?.minBuyin || 0 }).max;
  const canRemoveChips = chipsEditable && !meLive && myPending === 0 && removeMax > 0;
  const reduceTargets = state ? autoReduceOptions({ minBuyin: state.minBuyin || 0, maxBuyin: state.maxBuyin || 0, bb: state.bb }) : [];
  const openAddChips = () => {
    if (!canAddChips) return;
    void refreshUser();
    setRebuyAmount(rebuyMin);
    setRebuyOpen(true);
  };
  const openRemoveChips = () => {
    if (!canRemoveChips) return;
    setRemoveAmount(removeMax);
    setRemoveOpen(true);
  };
  const doRemoveChips = () => {
    const amount = Math.min(removeMax, Math.max(0, Math.floor(removeAmount)));
    if (amount > 0) send({ type: 'remove_chips', amount, key: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}` });
    setRemoveOpen(false);
  };
  const prizeKind = state?.walletKind === 'organizer_chips' ? 'organizer_chips' : tableAmountKind(state);
  const myTurnNow = !!me?.isMe && state?.street !== 'ended';
  useEffect(() => {
    if (!state || !myTurnNow) { timerWarnRef.current = ''; return; }
    const key = `${state.handNo}-${state.street}-${state.actor}`;
    const remaining = state.actionEndsAt - serverNow;
    if (remaining > 0 && remaining <= 5200 && timerWarnRef.current !== key) {
      timerWarnRef.current = key;
      sound.play('winding', { volume: .55 });
    }
  }, [now, state?.handNo, state?.street, state?.actor, state?.actionEndsAt, myTurnNow]);

  if (!user) return null;

  const reportTarget = chatReport
    ? { id: chatReport.userId, nick: chatReport.nick }
    : noteTarget && playerProfile?.user ? { id: Number(playerProfile.user.id), nick: String(playerProfile.user.nick) } : null;
  // The HUD's bubble chip uses the room's field-wide count, or this table's own field.
  const hudTournament = state?.tournament
    ? { ...state.tournament, heroStack: me?.stack, heroBounty: state.players.find((p) => p && p.isMe)?.bounty, playersLeft: state.tournament.playersLeft ?? state.players.filter((p) => p && !p.empty && Number(p.stack) > 0).length }
    : null;

  return (
    <div ref={tableRef} onWheel={onShuffleWheel} className={`table-screen theme-${theme.toLowerCase()}${state?.tournament ? ' table-tournament' : ''}${fourColor ? ' four-color' : ''}${animOff ? ' anim-off' : ''} layout-${buttonLayout} cards-${cardAnim} back-skin-${cardBack} front-${cardFront} room-bg-${roomBg}${myTurn ? ' my-turn' : ''}`} style={{ '--deal-speed': `${[0,.7,.58,.42,.32,.25][dealSpeed]}s` } as React.CSSProperties}>
      {stage.mode === 'portrait' && <BrowserSurface panel />}
      {state && !ready && <div role="status" className="seat-offline">Reconnecting… Actions paused</div>}
      <div className="table-topbar">
        <WindowControls onClose={closeWindow} />
        <span className={state?.tournament ? 'name tt-title-name' : 'name'}>{playName(state?.name) || 'Table'}</span>
        {state?.tournament && <span className="name tt-title-line">{tableTitleLine({ name: state.name || 'Table', buyin: state.tournament.buyin, fee: state.tournament.fee, sb: state.sb, bb: state.bb, tableIndex: state.tournament.tableIndex }, prizeKind, playMoney)}</span>}
        <span className="pill">{state ? `${state.seats}-max` : ''}</span>
        <span className={state?.tournament ? 'pill tt-title-dup' : 'pill'}>Blinds {state ? (state.tournament ? `${state.sb}/${state.bb}` : `${playMoney(state.sb)}/${playMoney(state.bb)}`) : ''}</span>
        <span className="pill">Hand #{state?.handNo ?? '-'}</span>
        {state?.rakePercent != null && state.rakeCap != null && (
          state.walletKind === 'organizer_chips'
            ? <span className="pill topbar-rake" title={`Rake ${state.rakePercent}% · Cap ${cashChips(state.rakeCap)}/hand`}>Rake {state.rakePercent}% · Cap {cashChips(state.rakeCap)}/hand</span>
            : <span className="pill topbar-rake" title="Cash-table rake is burned on every raked pot after the flop">Rake {state.rakePercent}% burned · Cap {Math.max(1, Math.round(state.rakeCap / 100)).toLocaleString(appLocale())} Play/hand</span>
        )}
        {state?.spin && (state.spin.payoutModel === 'pooled' ? <span className="pill" style={{ color: '#ffd98a' }}>Pooled prize {cashChips(state.spin.prize || (state.spin.entryTotal || 0) - (state.spin.rakeAmount || 0))} · Rake {state.spin.rakePercent}%</span> : state.spin.multiplier ? <span className="pill" style={{ color: '#ffd98a' }}>Spin {state.spin.multiplier}x · {spinChips(state.spin.prize)}</span> : null)}
        {state?.tournament && <span className={state.tournament.mysteryBattleStage ? 'pill' : 'pill tt-topbar-status'} style={{ color: '#ffd98a' }}>{state.tournament.mysteryBattleStage ? ({rush:'Rush',shootout:'Last-seat shootout',final:'Final table'} as Record<string,string>)[state.tournament.mysteryBattleStage]+' · ' : ''}Level {state.tournament.level}{state.tournament.pausedAt ? ' · Paused' : state.tournament.nextBlindAt ? ` · ${Math.max(0, Math.floor((state.tournament.nextBlindAt - now) / 1000 / 60))}m ${Math.max(0, Math.floor((state.tournament.nextBlindAt - now) / 1000) % 60).toString().padStart(2, '0')}s` : ''}{freerollWithoutPool(state.tournament, state.tournament.prizePool) ? '' : ` · Prize ${tablePrizeText(state.tournament, prizeKind, playMoney)}`}</span>}
        {state?.tournament && (state.tournament.tables || 1) > 1 && (
          <span className="pill tt-title-dup" style={{ color: '#ffd98a' }}>
            Table {state.tournament.tableIndex || 1}/{state.tournament.tables}
            {state.tournament.playersLeft != null ? ` · ${state.tournament.playersLeft} left` : ''}
          </span>
        )}
        {state?.tournament?.handForHand && <span className="pill">Hand-for-hand</span>}
        {state?.bombPot && <span className="pill" style={{ color: '#ffd98a' }}>BOMB POT</span>}
        <span className={`pill`} style={{ color: connected ? '#7fe0a0' : '#ff9a9a' }}>{connected ? 'Connected' : 'Reconnecting…'}</span>
        {observing && <span className="pill" style={{ color: '#9ad0ff' }}>Spectating</span>}
        {organizerChips && state?.spin && !me && <>
          {state.spinTicketValue ? <span className="pill">Prepaid entry ticket: {cashChips(state.spinTicketValue)}. Used when you take a seat.</span> : <button className="btn btn-dark btn-sm" disabled={ticketBusy} onClick={async () => {
            if (ticketBusy || !tableId || !window.confirm(`Buy a prepaid entry ticket for ${cashChips(state.minBuyin)} at this table? It does not reserve a seat.`)) return;
            const key = ticketKeys.current.get(tableId) || crypto.randomUUID(); ticketKeys.current.set(tableId, key); setTicketBusy(true);
            try { await organizerChipsApi.buySpinTicket(tableId, key); ticketKeys.current.delete(tableId); toast({ kind: 'success', title: 'Spin ticket purchased — take a seat to use it' }); }
            catch (error) { toast({ kind: 'error', title: error instanceof Error ? error.message : 'Ticket purchase failed' }); }
            finally { setTicketBusy(false); }
          }}>Buy prepaid Spin ticket</button>}
        </>}

        <div className="spacer" />
        {me && !observing && <button type="button" className="seat-lobby" onClick={() => browse('/?play=1')}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <path d="M1 1h6v6H1zm8 0h6v6H9zM1 9h6v6H1zm8 0h6v6H9z" />
          </svg> Lobby
        </button>}
        <button type="button" className="table-sound-btn" aria-label="Sound" aria-pressed={sound.enabled} data-tip="Sound" onClick={() => sound.setEnabled(!sound.enabled)}>{sound.enabled ? '🔊' : '🔇'}</button>
        <div className="table-settings-controls">
        <button type="button" className="table-gear" aria-label="Table options" data-tip="Table options" onClick={() => { setOptionsOpen(true); setMenuOpen(false); }}>⚙</button>
        <button type="button" className="table-history-btn" aria-label="Hand history" data-tip="Hand history" onClick={() => browse('/hand-history')}><img src="/assets/table/ui/ic-history.webp" alt="" /></button>
        <button type="button" className="reveal-toggle" aria-label="Card reveal animation" aria-pressed={squeezeEnabled} aria-disabled={!squeezeAllowed}
          title={squeezeAllowed ? `Card reveal animation ${squeezeEnabled ? 'on' : 'off'}` : '3D Squeeze requires Marketplace access'}
          onClick={() => {
            if (!squeezeAllowed) { toast({ kind: 'info', title: '3D Squeeze', body: 'Available in Marketplace: $1/month or $10 lifetime. Play Money previews are free.' }); return; }
            const next = !squeezeWanted; setSqueezeWanted(next); localStorage.setItem('openpoker.revealAnimation', next ? '1' : '0');
            if (!next) setSqueezing(false);
          }}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" />{!squeezeEnabled && <path d="m3 3 18 18" />}</svg>
        </button>
        </div>
        {!window.opener && <button className="popout-btn" onClick={() => window.open(location.href, '_blank', 'width=1200,height=961')} title="Open in a new window">Pop out</button>}
        {canArrangeTables() && <>
          <button type="button" className="table-arrange-btn" aria-label="Tile tables" data-tip="Tile tables" onClick={() => arrangeTables('tile')}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="8" height="7" rx="1.5" /><rect x="13" y="4" width="8" height="7" rx="1.5" /><rect x="3" y="13" width="8" height="7" rx="1.5" /><rect x="13" y="13" width="8" height="7" rx="1.5" /></svg>
          </button>
          <button type="button" className="table-arrange-btn" aria-label="Cascade tables" data-tip="Cascade tables" onClick={() => arrangeTables('cascade')}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="12" height="10" rx="1.5" /><rect x="6" y="7" width="12" height="10" rx="1.5" /><rect x="9" y="11" width="12" height="10" rx="1.5" /></svg>
          </button>
        </>}

        <button type="button" className="table-menu-btn" aria-label="Table menu" data-tip="Menu" aria-expanded={menuOpen} onClick={() => setMenuOpen((v) => !v)}>{stage.mode === 'portrait' && <PhoneMenuIcon />}<span className="menu-text">Menu</span></button>
        <button className="table-leave-btn" onClick={observing ? stopWatching : () => setConfirmLeave(true)}>{observing ? 'Stop watching' : 'Leave table'}</button>
      </div>

      {tableId && state && !state.tournament && !state.spin && !organizerChips && (
        <DailyLeaderboardRibbon tableId={tableId} stake={`${playMoney(state.sb)}/${playMoney(state.bb)}`} refreshKey={vpipHand} />
      )}

      {stage.mode !== 'portrait' && state && hudTournament && <TournamentHud walletKind={prizeKind} tournament={hudTournament} sb={state.sb} bb={state.bb} ante={state.ante} />}

      {!organizerChips && cashDrop && <CashDropBanner drop={cashDrop} />}

      {allInFx && (
        <div className="allin-flash" role="status" aria-label="All in">
          <div className="allin-plaque">
            <img className="allin-flare allin-flare-l" src="/assets/table/ui/fx-flare-left.webp" alt="" />
            <img className="allin-line" src="/assets/table/ui/fx-divider.webp" alt="" />
            <span className="allin-word">All in</span>
            <img className="allin-line" src="/assets/table/ui/fx-divider.webp" alt="" />
            <img className="allin-flare allin-flare-r" src="/assets/table/ui/fx-flare-right.webp" alt="" />
          </div>
          {ALLIN_SPARKS.map((s, i) => <i key={i} className="allin-spark" style={{ '--a': `${s.a}deg`, '--r': `${s.r}px`, '--d': `${s.d}s` } as React.CSSProperties} />)}
        </div>
      )}

      {menuOpen && (
        <div className="table-menu" onClick={() => setMenuOpen(false)}>
          <button disabled={!me} onClick={() => {
            const value = !(sittingOut || sitOutNext);
            send({ type: 'sit_out', value });
            toast({ kind: 'info', title: value ? 'Sitting out next hand' : sittingOut ? 'Sitting back in' : 'Sit out cancelled' });
          }}>{sittingOut ? 'Post blinds / sit in' : sitOutNext ? '✓ Sitting out next hand' : 'Sit out next hand'}</button>
          {!state?.tournament && !state?.spin && (
            <>
              <button disabled={!me} aria-pressed={!!me?.sitOutNextBigBlind} title="Sit out when the big blind would reach you" onClick={() => send({ type: 'option', tableId, sitOutNextBigBlind: !me?.sitOutNextBigBlind })}>{me?.sitOutNextBigBlind ? '✓ ' : ''}Sit out next big blind</button>
              <button disabled={!me} aria-pressed={!!me?.leaveAfterHand} title="Cash out automatically when this hand ends" onClick={() => send({ type: 'option', tableId, leaveAfterHand: !me?.leaveAfterHand })}>{me?.leaveAfterHand ? 'Leaving after this hand · Cancel' : 'Leave table after this hand'}</button>
            </>
          )}
          <button disabled={!me} aria-pressed={!!me?.sitOutAll} title="Sit out next hand at every table you are seated at" onClick={() => send({ type: 'sit_out_all', value: !me?.sitOutAll })}>{me?.sitOutAll ? '✓ ' : ''}Sit out at all tables</button>
          <button disabled={!canAddChips} onClick={() => { openAddChips(); setMenuOpen(false); }}>Add chips</button>
          <button disabled={!canRemoveChips} title={canRemoveChips ? '' : 'Remove chips above the table minimum between hands'} onClick={() => { openRemoveChips(); setMenuOpen(false); }}>Remove chips</button>
          <button onClick={() => { const v = !autoRebuy; setAutoRebuy(v); localStorage.setItem('ggpoker.autorebuy', v ? '1' : '0'); }}>{autoRebuy ? '✓ ' : ''}Auto rebuy</button>
          <button disabled={!canRabbit} title={canRabbit ? '' : 'Rabbit hunt is available after a hand ends with an incomplete board'} onClick={() => { send({ type: 'rabbit' }); sound.play('rabbit'); }}>Rabbit hunt</button>
          <button className="menu-desktop-only" onClick={() => setFxEffect('chip_shuffle')}>FX preview</button>
          <button disabled={!me} title={me ? '' : 'Take a seat first'} onClick={() => send({ type: 'shuffle' })}>Shuffle chips</button>
          {state?.ownerId === user?.id && state.private && (
            <button onClick={async () => { setMuteOpen(true); setMenuOpen(false); try { const r = await api.hostMutes(tableId); setMutes((r.muted || []).map((m) => m.user_id)); } catch { setMutes([]); } }}>Table moderation…</button>
          )}
          <button className="menu-desktop-only" aria-pressed={hotkeyPrefs.enabled} title="Turn table hotkeys on or off in every table window" onClick={toggleHotkeys}>{hotkeyPrefs.enabled ? '✓ ' : ''}Hotkeys</button>
          <div className="menu-section">Card animation</div>
          <div className="anim-switch">
            {([['deal', 'Deal'], ['flip', 'Flip'], ['slide', 'Slide'], ['off', 'Off']] as const).map(([key, label]) => (
              <button key={key} className={cardAnim === key ? 'on' : ''} aria-pressed={cardAnim === key} onClick={() => chooseCardAnim(key)}>{label}</button>
            ))}
          </div>
          <div className="menu-section">This table{hasLookOverride ? ' · custom' : ''}</div>
          <div className="look-row" onClick={(e) => e.stopPropagation()}>
            <select aria-label="Felt colour for this table" value={theme} onChange={(e) => setTableLook({ theme: e.target.value })}>
              {TABLE_THEMES.map((t) => <option key={t} value={t}>{TABLE_THEME_LABELS[t]}</option>)}
            </select>
            <select aria-label="Background for this table" value={roomBg} onChange={(e) => setTableLook({ roomBg: e.target.value })}>
              {ROOM_BGS.map((b) => <option key={b} value={b}>{ROOM_BG_LABELS[b]}</option>)}
            </select>
          </div>
          <button disabled={!hasLookOverride} onClick={() => setTableLook(null)}>Use Game Settings look</button>
          <div className="menu-section menu-desktop-only">Button layout</div>
          <div className="layout-switch menu-desktop-only">
            {([['bottom', 'Bottom bar'], ['side', 'Side panel'], ['float', 'Floating']] as const).map(([key, label]) => (
              <button key={key} className={buttonLayout === key ? 'on' : ''} aria-pressed={buttonLayout === key} onClick={() => chooseLayout(key)}>{label}</button>
            ))}
          </div>
          {isHost && <button disabled={!me} title={me ? '' : 'Take a seat first'} onClick={() => send({ type: 'option', tableId, straddle: !state?.straddle })}>{state?.straddle ? '✓ ' : ''}Allow straddles at this table</button>}
          {state?.straddle && <button disabled={!me} title="Post a straddle automatically whenever you are asked" onClick={() => send({ type: 'option', tableId, autoStraddle: !me?.autoStraddle })}>{me?.autoStraddle ? '✓ ' : ''}Auto-straddle</button>}
          <button disabled={!me} title={me ? '' : 'Take a seat first'} onClick={() => { const v = !autoMuck; setAutoMuck(v); localStorage.setItem('ggpoker.automuck', v ? '1' : '0'); send({ type: 'option', tableId, autoMuck: v }); }}>{autoMuck ? '✓ ' : ''}Auto-muck losing hand</button>
          {!!state?.runItOffered && <button disabled={!me} title={me ? '' : 'Take a seat first'} onClick={() => send({ type: 'option', tableId, runItAsk: !(me?.runItAsk ?? true) })}>{(me?.runItAsk ?? true) ? '✓ ' : ''}Offer to run it more than once</button>}
          {state?.spin && <button disabled title="Insurance is chosen with the buy-in, before the prize draw">Insurance — choose before joining</button>}
          <button onClick={() => { const v = !fourColor; setFourColor(v); localStorage.setItem('ggpoker.fourcolor', v ? '1' : '0'); }}>{fourColor ? '✓ ' : ''}Four-colour deck</button>
          <button onClick={() => { const v = !animOff; setAnimOff(v); localStorage.setItem('ggpoker.animations', v ? '0' : '1'); }}>{animOff ? 'Enable animations' : 'Disable animations'}</button>
          <button onClick={() => browse('/hand-history')}>Hand history</button>
          <button onClick={() => { sessionStorage.setItem('ggpoker.settingsTab', 'table'); browse('/settings'); }}>Table settings</button>
          {observing ? <button onClick={stopWatching}>Stop watching</button> : <button onClick={() => setConfirmLeave(true)}>Leave table</button>}
          <div className="menu-version">v{APP_VERSION} · build {buildLabel(APP_BUILD)}</div>
        </div>
      )}

      {state?.tournament?.goDealAvailable && !state.icmDeal && state.tournament.id && user && !observing && <GoDealPanel key={state.tournament.id} event={state.tournament.id} userId={user.id}/>}
      {state?.tournament?.id && user && me && !observing && (
        <MttTableControls
          tableDealActive={!!state.icmDeal}
          tournament={state.tournament}
          me={me}
          seats={state.players || []}
          userId={user.id}
          walletKind={prizeKind}
          serverNow={serverNow}
          onSocketAddon={ready ? idempotencyKey => send({ type: 'addon', idempotencyKey }) : undefined}
          onNotice={(title, body, kind = 'info') => toast({ kind, title, body })}
        />
      )}
      <TableOptionsSheet
        open={optionsOpen}
        onClose={() => setOptionsOpen(false)}
        me={me ?? undefined}
        tableStraddle={!!state?.straddle}
        runItOffered={!!state?.runItOffered}
        onOption={(msg) => send({ type: 'option', tableId, ...msg })}
        betPrefs={betPrefs}
        onBetPrefs={saveBetPrefs}
        confirmBets={confirmBets}
        onConfirmBets={setConfirmBets}
        joinWaitForBlinds={joinWaitForBlinds}
        onJoinWaitForBlinds={changeJoinWait}
      />

      {myTurn && !observing && !squeezing && (
        <div className="turn-timer-bar turn-timer-background" aria-hidden="true"><i style={{ width: `${timerPct * 100}%` }} /></div>
      )}

      <SeatDock
        items={dockItems({ seated: !!me && !observing, cash: !state?.tournament && !state?.spin, straddleAllowed: !!state?.straddle })}
        active={{ straddle: !!me?.autoStraddle, sitoutHand: sittingOut || sitOutNext, sitoutBB: !!me?.sitOutNextBigBlind }}
        disabled={{ addChips: !canAddChips }}
        onPick={(key: DockKey) => {
          if (key === 'straddle') send({ type: 'option', tableId, autoStraddle: !me?.autoStraddle });
          else if (key === 'sitoutHand') {
            const value = !(sittingOut || sitOutNext);
            send({ type: 'sit_out', value });
            toast({ kind: 'info', title: value ? 'Sitting out next hand' : sittingOut ? 'Sitting back in' : 'Sit out cancelled' });
          } else if (key === 'sitoutBB') send({ type: 'option', tableId, sitOutNextBigBlind: !me?.sitOutNextBigBlind });
          else if (key === 'addChips') openAddChips();
        }}
      />

      <div className="room-mark" />
      <div className="room-ambient" aria-hidden="true">
        <span className="room-light l1" />
        <span className="room-light l2" />
        <span className="room-light l3" />
        <div className="room-dust">
          {Array.from({ length: 14 }).map((_, i) => <i key={i} style={{ '--i': i } as React.CSSProperties} />)}
        </div>
      </div>
      <div className="room-floor" />
      <div ref={stageRef} className={`table-stage stage-${stage.mode}${stage.short ? ' stage-short' : ''}${stage.fitted ? ' stage-fit' : ''}${stage.desktop ? ' stage-desktop' : ''}`} style={{ left: stage.left, top: stage.top, width: stage.width, height: stage.height, '--seat-scale': stage.seatScale, '--center-scale': stage.centerScale, '--run-card-h': `${runCardHeight(stage.height, state?.boards?.length ?? 1, stage.seatScale, stage.centerScale)}px` } as React.CSSProperties}>
      {stage.mode === 'portrait' && <PhoneRail />}
      <div className="felt" />
      {state?.tournament && <BreakCard breakUntil={state.tournament.breakUntil} level={state.tournament.level} sb={state.sb} bb={state.bb} />}
      {state?.tournament && <BreakLeaderboard tournamentId={state.tournament.id ?? undefined} breakUntil={state.tournament.breakUntil} bb={state.bb} walletKind={prizeKind}
        bounty={(state.tournament.bounty || 0) > 0} myId={user?.id ?? state.players.find((p) => p && !p.empty && p.isMe)?.id} />}
      {stage.mode === 'portrait' && state && hudTournament && <TournamentHud walletKind={prizeKind} tournament={hudTournament} sb={state.sb} bb={state.bb} ante={state.ante} />}
      <div className="table-watermark stage-mark" aria-hidden="true"><b>OpenPlayers</b><span>{playName(state?.name)}</span></div>
      <div className={`table-center${(state?.boards?.length ?? 0) > 1 ? ' multi-board-center' : ''}`}>
        <div className="pot-stack">
          {chipShuffle ? (
            <div
              className="chip-shuffle"
              aria-hidden="true"
              style={{ backgroundPosition: `${shuffleFramePosition(chipShuffle.frame).x}% ${shuffleFramePosition(chipShuffle.frame).y}%` }}
            />
          ) : potColumns.length > 0 && (
            <div className="pot-chips" aria-hidden="true">
              {potColumns.map((col) => (
                <span key={col.denom} className={`pot-chip-col denom-${col.denom}`}>
                  {Array.from({ length: col.count }, (_, i) => <i key={i} />)}
                </span>
              ))}
            </div>
          )}
          {waitsForMe && <div className="deal-invite" role="status"><span className="deal-invite-cards" aria-hidden="true"><i /><i /></span><span>Cards are dealt when you take a seat.</span></div>}
          {!winFx && !waitsForMe && <div className="pot-label" role="button" tabIndex={0} aria-label="Toggle pot and stacks between amounts and big blinds" onClick={cycleStackMode} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); cycleStackMode(); } }}><span>{runPot === null ? 'Total Pot ' : 'Remaining Pot '}</span><strong data-amount={runPot ?? state?.pot}>{amt(runPot ?? state?.pot)}</strong></div>}
        </div>
        {!winFx && runPot === null && livePots.length > 1 && <div className="live-pots">{livePots.map((amount, i) => {
            const [x, y] = potOffset(i, stageRef.current?.offsetWidth || NATIVE_TABLE_WIDTH);
            return (
              <div key={i} className={'live-pot' + (i === 0 ? ' main' : '')} style={{ transform: `translate(calc(-50% + ${x}px), ${y}px)` }}>
                {i > 0 && <div className="pot-chips live" aria-hidden="true">
                  {potChipLayout(amount, state?.bb || 1).map((col) => (
                    <span key={col.denom} className={`pot-chip-col denom-${col.denom}`}>
                      {Array.from({ length: col.count }, (_, k) => <i key={k} />)}
                    </span>
                  ))}
                </div>}
                <span className="live-pot-label">{i === 0 ? 'Main' : `Side ${i}`} {amt(amount)}</span>
              </div>
            );
        })}</div>}
        {!organizerChips && badBeat && <div className="bad-beat-banner" role="alert" onClick={() => setBadBeat(null)}>
          <div className="bbj-title">BAD BEAT JACKPOT!</div>
          <div className="bbj-total">{playMoney(badBeat.total)}</div>
          {badBeatRows(badBeat).map((row) => (
            <div className="bbj-row" key={row.label}><span>{row.label}</span><b>{row.names}</b><em>{playMoney(row.amount)}</em></div>
          ))}
        </div>}
        {(state?.boards?.length ?? 0) > 1 ? (
          <div className="multi-boards" data-resolving={shownRunAwards.hand === state!.handNo && shownRunAwards.count > 0} aria-label={`${state!.boards!.length} boards`}>
            {state!.boards!.map((run, boardIndex) => {
              const awarded = shownRunAwards.hand === state!.handNo && boardIndex < shownRunAwards.count;
              const current = awarded && boardIndex === shownRunAwards.count - 1 && runHeld;
              return <div className={`multi-board${awarded ? ' awarded' : ''}${current ? ' current' : ''}`} data-board={boardIndex + 1} key={`${state!.handNo}-run-${boardIndex + 1}`} aria-label={`Board ${boardIndex + 1}`}>
                <span className="multi-board-label">{boardIndex + 1}</span>
                <div className="board">
                  {run.map((c, i) => {
                    const delay = runPlan?.delays[boardIndex]?.[i] ?? null;
                    return <PlayingCard key={`run${boardIndex + 1}-${state?.handNo}-${i}-${c}`} card={c} size="mini" dealt={delay !== null} className={focusClass(boardIndex === focusedRun ? winnerFocus?.board : undefined, i)} style={delay !== null ? { animationDelay: `${delay}ms` } : undefined} />;
                  })}
                </div>
                {awarded && runAwards[boardIndex]?.winners.map((winner) => {
                  const vector = awardVectors[`${boardIndex}-${winner.seat}`];
                  return vector && <div className="board-particles" data-seat={winner.seat} aria-hidden="true" key={winner.seat} style={{ '--award-x': `${vector[0]}px`, '--award-y': `${vector[1]}px` } as React.CSSProperties}>
                    {Array.from({ length: 9 }, (_, i) => <i key={i} style={{ '--particle': i } as React.CSSProperties} />)}
                  </div>;
                })}
                {awarded && runHeld && runAwards[boardIndex] && <span className="multi-board-result" aria-live={current ? 'polite' : 'off'}>
                  {runAwards[boardIndex].winners.map((winner) => {
                    const amount = (state?.result?.byBoard?.[boardIndex] || []).filter((share: { seat: number }) => share.seat === winner.seat).reduce((sum: number, share: { amount: number }) => sum + share.amount, 0);
                    return `${winner.nick} +${chip(amount)}`;
                  }).join(' · ')}
                </span>}
              </div>;
            })}
          </div>
        ) : <div className="board">
          {(state?.board || []).map((c, i) => {
            const [dxp, dyp] = state && state.button >= 0 ? seatPos(state.button) : [50, 12];
            const fromX = Math.round((50 - dxp) * 4);
            const fromY = Math.round((45 - dyp) * 3);
            const delay = `${(i < 3 ? i : 0) * 0.07}s`;
            return <PlayingCard key={`${state?.handNo}-${i}-${c}`} card={c} dealt className={focusClass(winnerFocus?.board, i)} style={{ '--dx': `${fromX}px`, '--dy': `${fromY}px`, animationDelay: delay } as React.CSSProperties} />;
          })}
          {othersChoosingRuns && <div className="extra-boards"><div className="run-wait-note">Players are choosing how many times to run it</div></div>}
          {state && state.board.length === 0 && state.street !== 'idle' && (
            <div className="street-label" style={{ color: 'rgba(255,255,255,.35)', fontSize: 12, letterSpacing: 2 }}>PRE-FLOP</div>
          )}
        </div>}
        {handInfo && showHand && (state?.boards?.length ?? 0) <= 1 && (
          <div className="hand-strength">{handInfo.name}{holeLabel && <span className="hand-hole"> <span>·</span> {holeLabel}</span>}</div>
        )}
        {rabbit.length > 0 && (
          <div className="rabbit-row">
            <span className="rabbit-label">Rabbit hunt</span>
            {rabbit.map((c, i) => <PlayingCard key={i} card={c} size="mini" />)}
          </div>
        )}
      </div>

      {(state?.players || []).map((p) => {
        if (!p || p.empty) {
          const [x, y] = seatPos(p.seat);
          if (p.reserved || canTakeSeat) {
            return (
              <div key={p.seat} className="seat seat-take" style={{ left: `${x}%`, top: `${y}%` }}>
                <TakeSeatControl reserved={!!p.reserved} onTake={() => send({ type: 'reserve_seat', seat: p.seat })} />
              </div>
            );
          }
          return (
            <div key={p.seat} className="seat" style={{ left: `${x}%`, top: `${y}%`, opacity: .5 }}>
              <div className="avatar-wrap"><div className="face" style={{ fontSize: 26, color: '#555' }}>+</div></div>
              <div className="plate"><div className="nm" style={{ color: '#777' }}>Open seat</div></div>
            </div>
          );
        }
        const [x, y] = seatPos(p.seat);
        const isActor = state?.actor === p.id;
        const winAmount = runHeld ? 0 : p.winAmount || 0;
        const equity = state?.allInEquity?.handNo === state?.handNo && !p.folded && (state?.street !== 'idle' && (state?.street !== 'ended' || runReleasedHand !== state.handNo))
          ? state?.allInEquity?.players.find(entry => entry.seat === p.seat) : undefined;
        const committedAllIn = !!p.allIn && !!p.inHand && !p.folded && state?.street !== 'ended' && state?.street !== 'idle';
        return (
          <div
            key={p.seat}
            data-seat={p.seat}
            className={'seat' + (p.isMe ? ' me' : '') + (p.isMe && squeeze ? ' squeeze' : '') + (p.folded ? ' folded' : '') + (isActor ? ' active' + turnUrgencyClass(clockSeconds, !!p.isMe) : '') + (winAmount > 0 ? ' winner' : '')}
            style={{ left: `${x}%`, top: `${y}%`, cursor: p.nick ? 'pointer' : 'default', ...(isActor ? { '--turn': timerPct } : {}) } as React.CSSProperties}
            onClick={() => { if (p.nick) openNote(p); }}
            title={p.nick ? 'Player note' : ''}
          >
            {isActor && p.isMe && !p.folded && clockSeconds != null && (
              <div className={'turn-badge' + (clockSeconds <= 5 ? ' hot' : '')} role="timer" data-tip="Timer" aria-label={`${clockSeconds} seconds left`}>
                <span>{clockSeconds}</span>
              </div>
            )}
            {isActor && clockSeconds != null && (
              <div className={`native-clock${clockSeconds <= 5 ? ' hot' : ''}${x < 30 ? ' clock-right' : ''}`} data-tip="Timer" aria-hidden="true">
                {String(Math.min(99, clockSeconds)).split('').map((d, i) => (
                  <img key={i} className="clock-digit" src={`/assets/table/clock/${d}${clockSeconds <= 5 ? '-hot' : ''}.png`} alt="" />
                ))}
              </div>
            )}
            {winAmount ? <div className="win-amount" data-seat={p.seat} data-amount={winAmount}>+{chip(winAmount)}</div> : null}
            {winAmount ? <img className="native-win" src={animOff ? '/assets/table/native-win-final.png' : '/assets/table/native-win-effect.png'} alt="" /> : null}
            {isActor && !p.folded ? <div className="timer" style={{ '--turn': timerPct } as React.CSSProperties} /> : null}
            <div
              data-count={p.cards?.length || 0}
              className={'cards' + (p.isMe && squeezing ? ' squeeze-target-hidden' : '') + (!p.isMe && showdownReveals[p.seat] != null && p.reveal ? ' showdown-reveal' : '') + (losersMucked && mucksAfterPayout(p) ? ' mucked' : '')}
              style={{ '--reveal-delay': `${showdownReveals[p.seat] || 0}ms` } as React.CSSProperties}
            >
              {(p.cards || []).map((c, i) => {
                const [px, py] = seatPosOf(p.seat!);
                const shown = (p.shown || []).includes(i);
                const pickable = p.isMe && canShowCards && c !== '??' && !shown;
                const markable = p.isMe && canMarkCards && c !== '??';
                const willShow = markable && marks.includes(i);
                const fadeUp = shown && shownFx.hand === state?.handNo && !!shownFx.seats[p.seat!]?.includes(i);
                const onCard = pickable ? () => showCards([i])
                  : markable ? () => send({ type: 'show_at_end', tableId, cards: toggleShowMark(marks, i) })
                  : null;
                return (
                  <span
                    key={`${state?.handNo}-${p.seat}-${i}`}
                    className={'card-slot' + (pickable ? ' pickable' : '') + (markable ? ' markable' : '') + (willShow ? ' will-show' : '') + (shown ? ' shown' : '') + (fadeUp ? ' fade-up' : '')}
                    onClick={onCard ? (ev) => { ev.stopPropagation(); onCard(); } : undefined}
                    data-tip={pickable ? 'Show this card' : willShow ? 'Shown when the hand ends · tap to cancel' : markable ? 'Show this card when the hand ends' : undefined}
                  >
                    {willShow && <img className="show-mark" src="/assets/table/ui/ic-show-card.webp" alt="" />}
                      <PlayingCard card={c} size="mini" dealt className={focusClass(winnerFocus ? winnerFocus.hole[p.seat!] ?? [] : undefined, i)}
                        style={{ '--dx': `${(50 - px) * 8}px`, '--dy': `${(45 - py) * 5.5}px`, animationDelay: `${i * 0.08}s` } as React.CSSProperties} />

                  </span>
                );
              })}
            </div>
            <div className="avatar-wrap">
              <img className="seat-ring" src={winAmount > 0 ? '/assets/table/ring_gold.png' : isActor ? '/assets/table/ring_gold.png' : '/assets/table/ring_silver.png'} alt="" />
              <div className="face">
                <Avatar name={p.nick || '?'} src={p.avatar || (p.isBot ? botFace(p.nick) : undefined)} size={54} />
              </div>
              <SeatBounty seat={p} walletKind={tableAmountKind(state)} knockout={p.id != null ? seatKnockouts[String(p.id)] : undefined} />
              {p.nick && !p.isMe && Object.hasOwn(seatVpip, p.nick) && <span className="vpip-badge" data-tip="VPIP: how often they put money in">{vpipOf(seatVpip, p.nick)}</span>}
              {committedAllIn && <span className="all-in-badge" aria-label="Player is all in"><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8" /><circle cx="10" cy="10" r="4" /><path d="M10 2v3m0 10v3M2 10h3m10 0h3" /></svg>ALL IN</span>}
              {(() => { const art = committedAllIn ? null : seatStatusArt(p); return art ? <img className="seat-status" src={art} alt="" aria-hidden="true" /> : null; })()}
            {p.id != null && (
              <SeatReaction store={chatStore} userId={Number(p.id)} showBubbles={showChatBubbles} showReactions={showReactions} />
            )}
            </div>
            {p.isMe && !observing && <HeroEmote onReact={sendReaction} />}
            {state?.tournament && <ChipRankMedal playerId={p.id} leaders={state.tournament.chipLeaders} />}
            <div className="plate">
              <div className="nm" title={p.nick || undefined}>
                {p.isBot && <span className="bot-badge" title="Computer player" aria-label="Bot">BOT</span>}
                <span className="nm-text" translate="no">{seatNick(p.nick)}</span>{p.nick ? <span className="seat-flag" aria-hidden="true">{seatFlag(p.nick, p.country)}</span> : null}
              </div>
              <div className={'st' + (isAllInStatus(p) ? ' st-allin' : '')} onClick={(e) => { e.stopPropagation(); cycleStackMode(); }} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); cycleStackMode(); } }} title="Toggle amounts and big blinds">
                {isAllInStatus(p) ? 'All-In' : stackLabel(runHeld ? (p.stack ?? 0) - (p.winAmount || 0) : p.stack)}
                {p.isMe && (p.pendingTopUp || 0) > 0 ? <span className="seat-pending" style={{ color: '#ffd98a', fontSize: '0.85em' }}> +{stackLabel(p.pendingTopUp)} pending</span> : null}
                {narrowScreen && (p.bet || 0) > 0 ? <span className="seat-bet-inline"> · {amt(p.bet).replace(/\.00$/, '')}</span> : null}
              </div>
              {equity && <div className="allin-equity" data-seat={p.seat} title="Expected share of the pot when betting closed; split pots and side pots included. Frozen before the runout.">
                <span>Equity</span> <b>{state?.allInEquity?.estimated ? '≈' : ''}{equity.percent.toFixed(state?.allInEquity?.decimalPlaces === 2 ? 2 : 1)}%</b>
              </div>}
            </div>
            {p.isMe && (state?.boards?.length || 0) > 1 && !p.folded && p.inHand && finishedRunBoards.hand === state?.handNo && finishedRunBoards.count > 0 && (
              <div className="board-outcomes" data-seat={p.seat} aria-label="Board results">
                {runAwards.slice(0, finishedRunBoards.count).map((award, index) => {
                  const won = award.seats.includes(p.seat!);
                  return <span className={won ? 'won' : 'lost'} key={index} title={`Board ${index + 1}: ${won ? 'won or shared' : 'lost'}`} aria-label={`Board ${index + 1}: ${won ? 'won or shared' : 'lost'}`}><small>{index + 1}</small>{won ? '👌' : '👎'}</span>;
                })}
              </div>
            )}

            {p.nick && notes[p.nick] && <span className="note-dot" title={`${noteColorTitle(notes[p.nick].color, noteLabels)}: ${notes[p.nick].note}`} style={{ '--note-color': noteColorHex(notes[p.nick].color) } as React.CSSProperties}>📝</span>}
            {p.lastAction && !p.folded && !BLIND_POSTS.has(p.lastAction.action) && (
              <div className={'action-badge ' + (p.lastAction.action || '').toLowerCase()}>
                {p.lastAction.action}{p.lastAction.amount ? ` ${amt(p.lastAction.amount)}` : ''}
              </div>
            )}
            {/* A seat that was never dealt in (just seated, waiting, sitting out) has nothing to fold. */}
            {p.folded && p.inHand && !p.sittingOut && !p.disconnected && <div className="action-badge fold">Fold</div>}
            {(p.disconnected || p.sittingOut) && !isAllInStatus(p) && <div className="action-badge away">{p.disconnected ? 'Reconnecting' : 'Sitting out'}</div>}

          </div>
        );
      })}

      {state && state.button >= 0 && (() => {
        const [dx, dy] = inward(seatPos(state.button), stage, me?.seat === state.button ? reach.heroDealer : reach.dealer, markerSide(state.button, reach.dealerSide, reach.heroDealerSide));
        return <div className="dealer-btn" style={{ left: `${dx}%`, top: `${dy}%`, '--dealer-dy': `${dealerShift}px` } as React.CSSProperties} data-tip="Dealer button" />;
      })()}

      {state && state.street !== 'idle' && ([['SB', state.sbSeat], ['BB', state.bbSeat]] as const).map(([label, seat]) => {
        if (seat == null || seat < 0) return null;
        // Phone blinds stay on the painted inner line as the stage resizes.
        const [dx, dy] = stage.mode === 'portrait' ? phoneBlindSpot(seatPos(seat), stage)
          : further(inward(seatPos(seat), stage, reach.blind, markerSide(seat, reach.blindSide, reach.heroBlindSide)), seatPos(seat), stage, me?.seat === seat ? reach.heroBlind - reach.blind : 0);
        return <div key={label} className={`blind-marker ${label.toLowerCase()}`} style={{ left: `${dx}%`, top: `${dy}%` }} aria-label={label === 'SB' ? 'Small blind' : 'Big blind'} title={label === 'SB' ? 'Small blind' : 'Big blind'} />;
      })}

      {(state?.players || []).filter((p) => p && !p.empty && (p.bet || 0) > 0).map((p) => {
        // On a desktop table your bet also steps aside, clear of the name of your hand.
        const [bx, by] = further(inward(seatPos(p.seat!), stage, p.seat === me?.seat ? reach.heroBet : reach.bet), seatPos(p.seat!), stage, 0, p.seat === me?.seat ? reach.heroBetSide : 0);
        const betCols = potChipLayout(p.bet || 0, state?.bb || 1, 4);
        return (
          <div key={'bet' + p.seat} className="table-bet" style={{ left: `${bx}%`, top: `${by}%` }}>
            <span className="wager-chips" aria-hidden="true">
              {betCols.map((col) => (
                <span key={col.denom} className={`wager-col denom-${col.denom}`}>
                  {Array.from({ length: Math.min(4, col.count) }, (_, i) => <i key={i} />)}
                </span>
              ))}
            </span>
            <span className="wager-amount">{amt(p.bet)}</span>
          </div>
        );
      })}

      {fx.map((f) => {
        const [x, y] = seatPos(f.seat);
        return <div key={f.id} className="float-chip" style={{ left: `${x}%`, top: `${y - 9}%` }}>{chip(f.amount)}</div>;
      })}

      </div>

      <div className="squeeze-host" ref={squeezeHostRef} />

      {winFx && (state?.boards?.length ?? 0) <= 1 && (
        <div className="win-overlay">
          <div className="confetti">{Array.from({ length: 18 }).map((_, i) => <i key={i} style={{ left: `${(i * 53) % 100}%`, animationDelay: `${(i % 9) * 0.08}s`, background: ['#ffd76a', '#ff6b6b', '#6bd6ff', '#9dff8a'][i % 4] }} />)}</div>
          <div className="win-title">WIN</div>
          <div className="win-amount-big">{chip(winFx.amount)}</div>
          <div className="win-nick" translate="no">{winFx.nick}</div>
        </div>
      )}

      <BotMoves state={state} busy={myTurn} />

      <TableChat store={chatStore} selfId={user?.id ?? null} readOnly={observing} bettingActive={myTurn}
        onBetPresets={() => setOptionsOpen(true)} onSend={sendChat} onReact={sendReaction} onMute={muteChatLine} onReport={reportChatLine}
        tableId={tableId} handOnTable={!state || state.street === 'idle' || resultShown === `${tableId}:${state.handNo}` ? null : state.handNo} formatChips={formatSessionChips} />

      {observing ? (
        <div className="action-bar spectator-actions">
          <div className="action-row">
            <div style={{ flex: 1, color: '#cfcfcf', fontSize: 13 }} role="status" aria-live="polite">{state?.tournament ? 'You are watching this tournament.' : waitBannerText}</div>
            {!state?.tournament && !seatsHeld && <button className={'btn ' + (myTableQueue && !offerLive ? 'btn-gold' : 'btn-red')} onClick={sitIn}><BrowserSurface key={myTableQueue && !offerLive ? 'gold' : 'red'} />{offerLive ? 'Take seat' : 'Take a seat'} · {chip(state?.minBuyin)}</button>}
            <button className="btn btn-dark" onClick={stopWatching}><BrowserSurface />Stop watching</button>
          </div>
        </div>
      ) : (
      <div className={'action-bar' + (squeezing ? ' squeeze-lock' : squeezeSettling ? ' squeeze-settle' : '') + (sittingOut ? ' sitting-out' : '')} ref={actionBarRef}>
        {straddleModel && (
          <div className="straddle-ask" role="dialog" aria-label="Straddle">
            <div className="straddle-ask-head">
              <b>Straddle to {chip(straddleModel.amount)}</b>
              <span className="straddle-time">TIME {straddleModel.secondsLeft}</span>
              <button className="title-icon" aria-label="Don't straddle" onClick={() => send({ type: 'straddle_decide', tableId, decision: 'no' })}>✕</button>
            </div>
            <div className="straddle-ask-note">You will be able to straddle at any position.</div>
            <div className="action-row">
              {straddleModel.showStraddle && <button className="btn btn-green" onClick={() => send({ type: 'straddle_decide', tableId, decision: 'yes' })}>Straddle to {chip(straddleModel.amount)}</button>}
              <button className="btn btn-red" onClick={() => send({ type: 'straddle_decide', tableId, decision: 'allin' })}>All-in to {chip(straddleModel.allInTo)}</button>
            </div>
          </div>
        )}
        {state?.flipStage && <small>{state.flipStage} Stage · OpenPlayers rules</small>}
        {state?.flipBurn && <div role="group" aria-label="Burn one card">Burn one card: {me?.cards?.map((card,index) =>
          <button key={index} onClick={() => send({type:'flip_burn',tableId,index,handNo:state.handNo})}>{card}</button>)}</div>}
        {state?.canDeal && <button onClick={() => send({type:'deal_request',tableId})}>Propose ICM deal</button>}
        {state?.icmDeal && <div role="status">ICM {state.icmDeal.status === 'made' ? 'deal made' : 'deal'}: {prizeAmount(state.icmDeal.amount, prizeKind, playMoney)} for you · {prizeAmount(state.icmDeal.reserve, prizeKind, playMoney)} for the title
          {state.icmDeal.status === 'voting' && <>{' · '}{Math.max(0,Math.ceil((state.icmDeal.endsAt-serverNow)/1000))}s
            {!state.icmDeal.accepted && <button onClick={() => send({type:'deal_vote',tableId,id:state.icmDeal!.id,accept:true})}>Accept</button>}
            <button onClick={() => send({type:'deal_vote',tableId,id:state.icmDeal!.id,accept:false})}>Decline</button></>}
        </div>}
        {runModel && (
          <div className="straddle-ask run-ask" role="dialog" aria-label="Run it">
            <div className="straddle-ask-head">
              <b>All in. How many times to run it?</b>
              <span className="straddle-time">TIME {runModel.secondsLeft}</span>
            </div>
            <div className="straddle-ask-note">{runModel.chosen ? `You chose: ${runsLabel(runModel.chosen)}. Waiting for the other player.` : 'Every all-in player must agree. The lowest choice is used.'}</div>
            {!runModel.chosen && (
              <div className="action-row">
                {runModel.options.map((runs) => (
                  <button key={runs} className={'btn run-choice' + (runs === 1 ? ' run-once' : '')} aria-label={runsLabel(runs)} onClick={() => send({ type: 'run_decide', tableId, runs })}>
                    <b className="run-n">{runs}×</b>
                    <span className="run-word">{runsShort(runs)}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {pendingBet && (
          <div className={'action-row confirm-row' + (pendingBet.action === 'allin' ? ' confirm-allin' : '')} role="alertdialog" aria-label="Confirm bet">
            <span className="confirm-text">
              Confirm {pendingBet.action === 'allin' ? 'all in for' : (state?.currentBet || 0) > 0 ? 'raise to' : 'bet'}{' '}
              {amt(pendingBet.amount)}?
            </span>
            <button className="btn confirm-ok" onClick={() => { const b = pendingBet; setPendingBet(null); act(b.action, b.amount); }}>Confirm</button>
            <button className="btn confirm-cancel" onClick={() => setPendingBet(null)}>Cancel</button>
            <button className="btn confirm-skip" title="Bet now and stop asking; turn it back on in Table options" onClick={() => { const b = pendingBet; setPendingBet(null); setConfirmBets(false); act(b.action, b.amount); toast({ kind: 'info', title: 'Bet confirmation off', body: 'Turn it back on in Table options (gear).' }); }}>Don't ask again</button>
          </div>
        )}
        {canShowCards && (
          <div className="action-row show-row">
            <span style={{ color: '#ffd98a', fontSize: 12.5 }}>Show your cards?</span>
            <div className="grow" />
            {showOptions(me?.cards || [], me?.shown || []).map((o) => (
              <button key={o.indices.join('-')} className={'btn btn-sm show-opt' + (o.indices.length > 1 ? ' btn-gold' : ' btn-ghost')} onClick={() => showCards(o.indices)}>
                Show <b>{o.label}</b>
              </button>
            ))}
          </div>
        )}
        {me && !state?.tournament && !state?.spin && (me.stack || 0) <= 0 && !me.inHand && (state?.street === 'ended' || state?.street === 'idle' || !!rebuyOffer) && (
          <div className="action-row" style={{ justifyContent: 'center', gap: 10 }}>
            <span style={{ color: '#ffd98a', fontSize: 13 }}>You are out of chips.</span>
            <button className="btn btn-gold btn-sm" onClick={() => { if (rebuyOffer && rebuyOffer.until <= now) setRebuyOffer(null); openAddChips(); }}>Reload {chip(rebuyMin)}</button>
          </div>
        )}
        {sittingOut && (
          <div className="action-row sitout-row">
            <span className="sitout-copy"><b className="sitout-title">Sitting out</b>{sitOutText && <b className="sit-out-clock-inline" role="timer" aria-label="Sit-out time left">{sitOutText}</b>}</span>
            <div className="grow" />
            {!state?.tournament && (
              <label className="wait-blinds" title="Come back on your big blind instead of posting now">
                <input type="checkbox" checked={!!me?.waitForBlinds} onChange={(e) => send({ type: 'option', tableId, waitForBlinds: e.target.checked })} /> Wait for Blinds
              </label>
            )}
            <button className="btn btn-back" onClick={() => send({ type: 'sit_out', value: false })}>I'm back</button>
          </div>
        )}
        {!sittingOut && me?.waitingForBigBlind && (
          <div className="action-row sitout-row">
            <span className="sitout-copy"><b className="sitout-title">Waiting for the big blind</b><small>You are dealt in when it reaches your seat.</small></span>
            <div className="grow" />
            <button className="btn btn-ghost btn-post-now" onClick={() => send({ type: 'option', tableId, waitForBlinds: false })}>Post now</button>
          </div>
        )}
        {waitsForNextHand && (
          <div className="action-row sitout-row" role="status">
            <span className="sitout-copy"><b className="sitout-title">You have a seat</b><small>Your cards come with the next hand.</small></span>
          </div>
        )}
        <FastFoldButton
          game={state?.game}
          street={state?.street}
          handNo={state?.handNo}
          me={me}
          quickFold={state?.quickFold}
          onFastFold={() => {
            setPreAction(null);
            setTimeout(() => sound.play('voiceFold', { volume: .6 }), 120);
            send({ type: 'action', action: 'quickfold', handNo: state?.handNo });
          }}
        />
        {canPreAct && !squeezing && (
          <div className="reserved-actions" role="group" aria-label="Actions on your next turn">
            <button
              type="button"
              aria-pressed={preAction?.kind === 'checkfold'}
              onClick={() => setPreAction(preAction?.kind === 'checkfold' ? null : { kind: 'checkfold' })}
            ><span className="reserve-text">{toCall > 0 ? 'Fold' : 'Check / Fold'}</span></button>
          </div>
        )}
        {/* Betting buttons only while it is your decision (portrait layout): pre-actions cover
            the wait, and nothing shows once you are all in, folded or out of the hand. */}
        {!myTurn ? null : state?.allInOrFold ? (
          <div className="action-row aof-row">
            {timeBankControl}
            <button className="act-btn act-fold" disabled={!myTurn} onClick={() => act('fold')}><BrowserSurface />Fold</button>
            <button className="act-btn act-allin" disabled={!myTurn} onClick={() => requestBet('allin', allInTo)}><BrowserSurface />All-in{me?.stack ? ` ${amt(me.stack)}` : ''}</button>
            <div className="grow" />
            <span className="aof-note">All-in or fold only</span>
          </div>
        ) : (
        <div className="action-row main-actions">
          {timeBankControl}
          <button className="act-btn act-fold" disabled={!myTurn} onClick={() => act('fold')}><BrowserSurface />Fold</button>
          {toCall === 0 ? (
            <button className="act-btn act-check" disabled={!myTurn || !!state?.allInOrFold} onClick={() => act('check')}><BrowserSurface />Check</button>
          ) : (
            <button className="act-btn act-call" disabled={!myTurn || (!!state?.allInOrFold && !facingShove)} onClick={() => act('call')}>
              <BrowserSurface /><span className="act-word">Call</span> <b className="act-amt">{amt(toCall)}</b>
            </button>
          )}
          {odds && (
            <span className="pot-odds" title="The pot is laying you this price. Call if you expect to win more often than the percentage shown.">
              Pot odds {odds.ratio.toFixed(1)}:1 · need {Math.round(odds.equityNeeded * 100)}%
            </span>
          )}
          <div className="grow" />
          <div className="quick-bets">
            {(state && canRaise ? shownBets(presetValues, presetOpening, { pot: state.pot, currentBet: state.currentBet, bb: state.bb }, toCall, maxTo) : presetValues).map((value, i) => {
              if (value === null) return <button key={i} disabled aria-hidden="true"><span className="qb-tag" /> <b className="qb-amt">–</b></button>;
              const target = state ? betTarget(value, presetOpening, { pot: state.pot, currentBet: state.currentBet, bb: state.bb }, toCall, minTo, maxTo, roundUnit) : minTo;
              return <button key={i} aria-pressed={raiseTo === target} disabled={!myTurn || !canRaise} onClick={() => setRaiseTo(target)}><span className="qb-tag">{betLabel(value, presetOpening)}</span> <b className="qb-amt">{amt(target)}</b></button>;
            })}
          </div>
          <input
            className="bet-slider"
            type="range"
            min={minTo}
            max={Math.max(minTo, maxTo)}
            step={betStep}
            value={raiseTo}
            aria-label="Bet amount"
            aria-valuetext={amt(raiseTo)}
            title={`${amt(minTo)} – ${amt(Math.max(minTo, maxTo))}`}
            disabled={!myTurn || !canRaise}
            onChange={(e) => setRaiseTo(sliderTarget(Number(e.target.value), betStep, maxTo))}
          />
          <div className="bet-stepper">
            <button
              type="button"
              className="bet-step"
              aria-label="Bet less"
              data-tip="Bet less"
              disabled={!myTurn || !canRaise || raiseTo <= minTo}
              onClick={() => nudgeBet(-1)}
            >−</button>
            <input
              className="amount-input"
              type="number"
              value={toInputValue(raiseTo, betUnit.divisor)}
              aria-label={betUnit.suffix ? `Bet amount in ${betUnit.suffix}` : 'Bet amount'}
              title={betUnit.suffix ? `Amount in big blinds (${amt(raiseTo)})` : undefined}
              disabled={!myTurn || !canRaise}
              min={toInputValue(minTo, betUnit.divisor)}
              max={toInputValue(maxTo, betUnit.divisor)}
              step={toInputValue(betStep, betUnit.divisor)}
              // Native bet input: focus selects the amount so typing replaces it; while typing
              // only the maximum applies, and the minimum is enforced on blur and on betting.
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => setRaiseTo(Math.min(maxTo, Math.max(0, fromInputValue(Number(e.target.value), betUnit.divisor))))}
              onBlur={() => setRaiseTo((v) => Math.max(minTo, Math.min(maxTo, v)))}
            />
            <button
              type="button"
              className="bet-step"
              aria-label="Bet more"
              data-tip="Bet more"
              disabled={!myTurn || !canRaise || raiseTo >= maxTo}
              onClick={() => nudgeBet(1)}
            >+</button>
          </div>
          <button
            className={'act-btn ' + (raiseTo >= allInTo ? 'act-allin' : 'act-raise') + (raiseTo !== minTo ? ' amount-adjusted' : '')}
            disabled={!myTurn || !canRaise}
            onClick={() => requestBet(raiseTo >= allInTo ? 'allin' : 'raise', raiseTo)}
          >
            <BrowserSurface /><span className="act-word">{raiseTo >= allInTo ? 'All in' : (state && state.currentBet > 0 ? 'Raise' : 'Bet')}</span> <b className="act-amt">{amt(raiseTo)}</b>
          </button>
        </div>
        )}
        <div className="action-row status-row" style={{ color: '#9a9a9a', fontSize: 11.5 }}>
          <span>{myTurn ? 'Your turn — choose an action' : state ? (state.actor ? 'Waiting for opponents…' : state.street === 'ended' ? 'Hand complete' : 'Dealing…') : 'Connecting…'}</span>
          <div className="grow" />
          {hotkeyHints && <span>{state?.allInOrFold ? `${hotkeyMap.fold} Fold · ${hotkeyMap.allin} All-in` : `${state?.potLimit ? 'Pot limit · ' : ''}${hotkeyMap.fold} Fold · ${hotkeyMap.check} Check/Call · ${hotkeyMap.raise} Raise · ${hotkeyMap.allin} ${state?.potLimit ? 'Pot' : 'All-in'}`}</span>}
          {hotkeyHints && <span>·</span>}
          <span>Hand #{state?.handNo ?? 0}</span>
          <span>·</span>
          <span>{me ? `Your stack ${stackLabel(me.stack)}${myPending > 0 ? ` (+${stackLabel(myPending)} next hand)` : ''}` : ''}</span>
          {canAddChips && <button className="btn btn-gold btn-sm" title={hotkeyMap.addChips ? `Add chips (${hotkeyMap.addChips})` : 'Add chips'} onClick={openAddChips}>Add Chips</button>}
          {chipButtons.cancelPending && <button className="btn btn-dark btn-sm" title="Refund the chips waiting for the next hand" onClick={cancelPending}>Cancel pending</button>}
          {canRemoveChips && <button className="btn btn-dark btn-sm" onClick={openRemoveChips}>Remove Chips</button>}
        </div>
      </div>
      )}

      {spinShow && state?.spin && state.spin.payoutModel !== 'pooled' && state.spin.multiplier != null && (
        <div className="spin-overlay">
          <div className="spin-title">JACKPOT SNG</div>
          <SpinWheel multiplier={state.spin.multiplier} onLand={() => sound.play('cheer', { volume: .7 })}>
          <div className="spin-prize">Prize pool <b>{organizerChips ? cashChips(state.spin.prize || (state.spin.entryTotal || 0) - (state.spin.rakeAmount || 0)) : spinChips(state.spin.prize)}</b></div>
          <div className="spin-sub">
            {state.spin.payouts?.some((p, i) => i > 0 && p > 0)
              ? state.spin.payouts.filter((p) => p > 0).map((p, i) => `${ordinal(i + 1)} ${organizerChips ? cashChips(p) : spinChips(p)}`).join(' · ')
              : `Good luck — ${state.seats}-handed winner takes all`}
          </div>
          </SpinWheel>
        </div>
      )}
      {spinShow && state?.spin?.payoutModel === 'pooled' && (
        <div className="spin-overlay">
          <div className="spin-title">POOLED SPIN &amp; GO</div>
          <div className="spin-center" style={{ width: 150, height: 150, fontSize: 38 }}>🏆</div>
          <div className="spin-prize">Prize pool <b>{organizerChips ? cashChips(state.spin.prize || (state.spin.entryTotal || 0) - (state.spin.rakeAmount || 0)) : spinChips(state.spin.prize)}</b></div>
          <div className="spin-sub">
            {`${cashChips(state.spin.entryTotal || 0)} entries · ${cashChips(state.spin.rakeAmount || 0)} rake · winner takes all`}
          </div>
        </div>
      )}

      {bountyReveals[0] && <BountyReveal key={bountyReveals[0].id} award={bountyReveals[0]} onDone={finishBountyReveal} onReveal={playBountyReveal} />}
      {fxEffect && <FxEffect key={fxEffect} name={fxEffect} onDone={clearFx} />}

      {ggRebuyUntil > 0 && state?.tournament && !tourneyWin && (
        <TourneyRebuyPrompt key={ggRebuyUntil} tournament={state.tournament} me={me} bb={state.bb || 0}
          until={ggRebuyUntil} now={serverNow} onDecline={() => setRebuyDeclined(ggRebuyUntil)}
          onNotice={(title, body, kind = 'info') => toast({ kind, title, body })} />
      )}
      {ggAddonBreak > 0 && state?.tournament && !tourneyWin && !ggRebuyUntil && (
        <TourneyAddonPrompt key={ggAddonBreak} tournament={state.tournament} bb={state.bb || 0}
          breakUntil={ggAddonBreak} now={serverNow} onAnswered={answerAddon}
          onNotice={(title, body, kind = 'info') => toast({ kind, title, body })} />
      )}
      {reentry && !tourneyWin && (
        <ReentryPrompt offer={reentry} walletKind={tableAmountKind(state)} onClose={() => setReentry(null)}
          onSeated={(tableId) => { setReentry(null); navigate(`/table/${tableId}`); }} />
      )}
      {tourneyWin?.crownCertificate && user && Number(tourneyWin.id) === user.id
        ? <CrownCelebration certificate={tourneyWin.crownCertificate} close={() => navigate('/')} atTable />
        : tourneyWin && (
        <div className="spin-overlay win">
          <div className="spin-title">{tourneyWin.finish || finishTitle(tourneyWin.place)}</div>
          <div style={{ fontSize: 60, margin: '10px 0' }}>{!tourneyWin.place || tourneyWin.place === 1 ? '🏆' : '🏅'}</div>
          <div className="spin-prize">{tourneyWin.nick}{finishPaid(tourneyWin) && <> wins <b>{finishPrizeText(tourneyWin, (n) => finishMoneyText(state, tourneyWin, n))}</b></>}</div>
          {(() => { const split = finishBreakdown(tourneyWin, (n) => wholeChipEvent(state, tourneyWin) ? Number(n).toLocaleString(appLocale()) : playMoney(n)); return split ? <FinishPrizeSplit split={split} unit={!wholeChipEvent(state, tourneyWin) ? undefined : state?.walletKind === 'organizer_chips' || tourneyWin.chipEconomy ? 'Cash Chips' : 'Play Money'} /> : null; })()}
          {(() => {
            const refund = finishRefundText(tourneyWin, amount => finishMoneyText(state, tourneyWin, amount));
            return refund && <div className="spin-sub">Bubble protection refund · {refund}</div>;
          })()}
          <div className="spin-sub">{tourneyWin.tableName}</div>
          {finishStatus(tourneyWin) && <div className="spin-sub" role="status">{finishStatus(tourneyWin)}</div>}
          {tourneyWin.carriedStack > 0 && <div className="spin-sub" role="status">Qualified for Final Day · {Number(tourneyWin.carriedStack).toLocaleString(appLocale())} chips from this flight</div>}
          {tourneyWin.finalId && <button className="btn btn-gold" onClick={() => navigate('/tournaments?id=' + encodeURIComponent(tourneyWin.finalId))}>View Final Day</button>}
          {tourneyWin.targetId && <button className="btn btn-gold" onClick={() => navigate('/tournaments?id=' + encodeURIComponent(tourneyWin.targetId))}>View target tournament</button>}
          {tourneyWin.tournamentId && <button className="btn btn-dark" onClick={() => navigate('/tournaments?id=' + encodeURIComponent(tourneyWin.tournamentId))}>View standings</button>}
          <button className="btn btn-gold" style={{ marginTop: 18 }} onClick={() => navigate('/')}>Back to lobby</button>
        </div>
      )}

      {spinWin && (
        <div className="spin-overlay win">
          <div className="spin-title">WINNER</div>
          <div className="spin-center" style={{ width: 150, height: 150, fontSize: 38 }}>{organizerChips || spinWin.payoutModel === 'pooled' ? '🏆' : `${spinWin.multiplier}x`}</div>
          <div className="spin-prize">{spinWin.nick} wins <b>{organizerChips ? cashChips(spinWin.prize) : spinChips(spinWin.prize)}</b></div>
          <button className="btn btn-gold" style={{ marginTop: 18 }} onClick={() => navigate('/')}>Back to lobby</button>
        </div>
      )}

      {muteOpen && state?.ownerId === user?.id && (
        <div className="modal-backdrop" onClick={() => setMuteOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ width: 430 }}>
            <div className="modal-head"><h3>Table chat moderation</h3><button className="title-icon" onClick={() => setMuteOpen(false)}>✕</button></div>
            <div className="modal-body">
              <p className="muted small" style={{ marginTop: 0 }}>Muted players can still bet and sit; they cannot send table chat.</p>
              {(state.players || []).filter((p) => p && !p.empty && Number(p.id) !== user?.id).map((p) => (
                <div key={p.seat} className="mute-row">
                  <div><b translate="no">{p.nick}</b><span>Seat {p.seat + 1}</span></div>
                  <button className={'btn btn-sm ' + (mutes.includes(Number(p.id)) ? 'btn-red' : 'btn-ghost')} onClick={async () => { const muted = !mutes.includes(Number(p.id)); await api.muteHostPlayer(tableId, Number(p.id), muted); setMutes((xs) => muted ? [...xs, Number(p.id)] : xs.filter((x) => x !== Number(p.id))); }}>{mutes.includes(Number(p.id)) ? 'Unmute' : 'Mute'}</button>
                </div>
              ))}
              {!(state.players || []).some((p) => p && !p.empty && Number(p.id) !== user?.id) && <p className="muted">No other seated players.</p>}
            </div>
          </div>
        </div>
      )}

      {noteTarget && (
        <div className="modal-backdrop player-details" onClick={() => setNoteTarget(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head"><h3>Note · {noteTarget.nick}</h3></div>
            <div className="modal-body">
              {playerProfile?.user && (
                <div className="player-profile-card">
                  <Avatar name={playerProfile.user.nick} src={playerProfile.user.avatar} size={52} />
                  <div>
                    <b translate="no">{playerProfile.user.nick}</b>
                    <span>VIP {playerProfile.user.vip_level} · {playerProfile.user.country || 'Local'} · {playerProfile.online ? 'At a table' : 'Offline'}</span>
                  </div>
                  <div className="row" style={{ marginLeft: 'auto' }}>
                    {playerProfile.user.id === user?.id ? (
                      <button className="btn btn-ghost btn-sm" onClick={() => { setNoteTarget(null); navigate('/my-page'); }}>My Page</button>
                    ) : (<>
                      <button className="btn btn-ghost btn-sm" disabled={friendAdded || playerProfile.friend || playerProfile.pending} onClick={async () => { await api.addFriend(playerProfile.user.nick); setFriendAdded(true); toast({ kind: 'success', title: 'Friend request sent', body: playerProfile.user.nick }); }}>{playerProfile.friend ? 'Friend' : (playerProfile.pending || friendAdded) ? 'Requested' : 'Add friend'}</button>
                      <button className="btn btn-ghost btn-sm" onClick={() => { setNoteTarget(null); navigate(`/my-page?dm=${playerProfile.user.id}`); }}>Message</button>
                      <button className="btn btn-ghost btn-sm" onClick={() => setReportOpen(true)} title="Report player">Report</button>
                    </>)}
                  </div>
                </div>
              )}
              {noteTarget?.nick && user && <OpponentHud tableId={tableId} nick={noteTarget.nick} playerId={noteTarget.id} formatChips={chip} />}
              {playerProfile?.stats && (
                <div className="player-stats-row"><span><b>{playerProfile.stats.played}</b> hands</span><span><b>{playerProfile.stats.won}</b> wins</span><span><b>{chip(playerProfile.stats.biggest)}</b> biggest</span></div>
              )}
              <textarea value={noteText} onChange={(e) => setNoteText(e.target.value)} rows={4} placeholder="Notes are private and only visible to you…"
                style={{ width: '100%', background: 'transparent', border: '1px solid #aaa', borderRadius: 5, color: '#eee', padding: 10, fontFamily: 'inherit' }} />
              <div className="row" style={{ marginTop: 10 }}>
                <NoteColorPicker value={noteColor} labels={noteLabels} onChange={setNoteColor} />
                <div style={{ flex: 1 }} />
                <button className="btn btn-ghost btn-sm" onClick={() => { setNoteText(''); saveNote(); }}>Delete</button>
              </div>
            </div>
            <div className="modal-foot">
              <button className="btn btn-dark" onClick={() => setNoteTarget(null)}>Cancel</button>
              <button className="btn btn-red" onClick={saveNote}>Save note</button>
            </div>
          </div>
        </div>
      )}

      {reportOpen && reportTarget && (
        <ReportPlayerModal target={reportTarget} handId={state?.handId} onClose={closeReport}
          initialDetail={chatReport ? `Chat: "${chatReport.text}"` : ''} />
      )}

      {reservation && state && (
        <BuyInDialog reservation={reservation} now={serverNow} format={chip}
          notice={shownNotice?.text}
          ticketValue={state.spinTicketValue} balance={organizerChips ? state.organizerBalance : user?.balance} scale={state.tournament || organizerChips ? 1 : 100}
          min={state.minBuyin || state.bb * 20} max={state.maxBuyin || state.bb * 100} step={Math.max(chipStep, state.bb || chipStep)}
          onCancel={() => { send({ type: 'cancel_reservation' }); }}
          onBuyIn={(amount) => { send({ type: 'join_table', buyin: amount, seat: reservation.seat, observe: false, waitForBlinds: joinWaitRef.current, ...seatTerms() }); }} />
      )}
      {rebuyOpen && (
        <div className="modal-backdrop" onClick={() => { setRebuyOpen(false); setRebuyOffer(null); }}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head"><h3>{rebuyOffer ? 'Reload' : 'Add Chips'}</h3></div>
            <div className="modal-body">
              <p className="muted small">Amount to add, up to the table maximum of {chip(state?.maxBuyin)}. Your stack is {chip(me?.stack)}{myPending > 0 ? `, with ${chip(myPending)} already pending` : ''}; your balance is {organizerChips ? cashChips(state?.organizerBalance) : chip(user?.balance ?? 0)}.</p>
              {(meLive || myPending > 0) && <p className="muted small" style={{ color: '#ffd98a' }}>You are in a hand: the chips are paid now and join your stack at the next deal. Leaving first refunds them.</p>}
              {rebuyOffer && (now < rebuyOffer.until
                ? <p className="muted small" style={{ color: '#ffd98a' }}>{Math.max(1, Math.ceil((rebuyOffer.until - now) / 1000))}s to reload before the next hand is dealt.</p>
                : <p className="muted small" style={{ color: '#ffd98a' }}>The next hand is dealing without you — reload to join the following one.</p>)}
              <input type="range" aria-label="Chips to add" min={rebuyFloor} max={rebuyCeil} step={Math.max(chipStep, state?.bb || chipStep)}
                value={Math.max(rebuyFloor, Math.min(rebuyCeil, rebuyAmount))}
                onChange={(e) => setRebuyAmount(Math.min(rebuyCeil, Math.max(rebuyFloor, Number(e.target.value))))} style={{ width: '100%' }} />
              <div className="between" style={{ marginTop: 8 }}>
                <span className="muted small">{chip(rebuyFloor)}</span>
                <b style={{ color: '#ffd98a' }}>{chip(Math.max(rebuyFloor, Math.min(rebuyCeil, rebuyAmount)))}</b>
                <span className="muted small">{chip(rebuyCeil)}</span>
              </div>
            </div>
            <div className="modal-foot">
              <button className="btn btn-dark" onClick={() => { setRebuyOpen(false); setRebuyOffer(null); }}>Cancel</button>
              {chipButtons.cancelPending && <button className="btn btn-dark" onClick={cancelPending}>Cancel pending</button>}
              <button className="btn btn-red" disabled={rebuyAmount <= 0 || rebuyAmount > rebuyCeil || rebuyAmount < rebuyFloor} onClick={doRebuy}>{rebuyAmount <= 0 ? 'Nothing to add' : 'Add chips'}</button>
            </div>
          </div>
        </div>
      )}
      {removeOpen && (
        <div className="modal-backdrop" onClick={() => setRemoveOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head"><h3>Remove Chips</h3></div>
            <div className="modal-body">
              <div className="between"><span className="muted small">Current chips</span><b>{chip(me?.stack)}</b></div>
              <p className="muted small">Chips above the table minimum of {chip(state?.minBuyin)} go back to your balance between hands.</p>
              <input type="range" aria-label="Chips to remove" min={0} max={removeMax} step={Math.max(chipStep, state?.bb || chipStep)}
                value={Math.min(removeMax, removeAmount)}
                onChange={(e) => setRemoveAmount(Math.min(removeMax, Math.max(0, Number(e.target.value))))} style={{ width: '100%' }} />
              <div className="between" style={{ marginTop: 8 }}>
                <span className="muted small">{chip(0)}</span>
                <b style={{ color: '#ffd98a' }}>{chip(Math.min(removeMax, removeAmount))}</b>
                <span className="muted small">{chip(removeMax)}</span>
              </div>
              {reduceTargets.length > 0 && (
                <label className="between" style={{ marginTop: 12 }}>
                  <span className="muted small">Always reduce my stack to</span>
                  <select aria-label="Always reduce my stack to" value={me?.autoReduceBB || 0}
                    onChange={(e) => send({ type: 'option', autoReduceBB: Number(e.target.value) || null })}>
                    <option value={0}>Off</option>
                    {reduceTargets.map((n) => <option key={n} value={n}>{n} BB</option>)}
                  </select>
                </label>
              )}
            </div>
            <div className="modal-foot">
              <button className="btn btn-dark" onClick={() => setRemoveOpen(false)}>Cancel</button>
              <button className="btn btn-red" disabled={removeAmount <= 0 || removeAmount > removeMax} onClick={doRemoveChips}>Remove chips</button>
            </div>
          </div>
        </div>
      )}

      {confirmLeave && !exitSummary && (
        <div className="modal-backdrop" onClick={() => setConfirmLeave(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head"><h3>Leave the table?</h3></div>
            <div className="modal-body">
              <p style={{ margin: 0, color: '#bbb' }}>
                {state?.tournament
                  ? state.tournament.progressiveBounty
                    ? 'You will sit out and continue paying blinds. Your stack will not be refunded.'
                    : 'Leaving forfeits your tournament entry and remaining chips. You will not receive a refund.'
                  : 'Your remaining stack will be returned to your balance. If you are in a hand, you will fold.'}
              </p>
            </div>
            <div className="modal-foot">
              <button className="btn btn-dark" onClick={() => setConfirmLeave(false)}>Stay</button>
              {!ready && <span role="status">Reconnect before leaving.</span>}
              <button className="btn btn-red" disabled={!ready || leaving} onClick={leave}>{leaving ? 'Leaving…' : 'Leave table'}</button>
            </div>
          </div>
        </div>
      )}
      {exitSummary && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Table exit summary">
          <div className="modal session-receipt">
            <div className="modal-head"><h3>Play Money session summary</h3></div>
            <div className="modal-body">
              <div className="between"><span>Buy-in + top-ups</span><b>{playMoney(exitSummary.buyIn)}</b></div>
              <div className="between"><span>Returned to wallet</span><b>{playMoney(exitSummary.returned)}</b></div>
              <div className="between"><span>Session result</span><b>{exitSummary.net > 0 && '+'}{playMoney(exitSummary.net)}</b></div>
              {exitSummary.postedBlinds != null && <div className="between receipt-blinds">
                <span>Blinds posted<small>Already included in the result</small></span>
                <b>{playMoney(exitSummary.postedBlinds)}</b>
              </div>}
              <div className="between"><span>Wallet balance</span><b>{playMoney(exitSummary.wallet)}</b></div>
            </div>
            {!openedByAnotherWindow() && <div className="receipt-links">
              <button type="button" onClick={() => navigate('/missions')}>Daily missions</button>
              {user?.is_guest && <button type="button" onClick={() => navigate(SIGN_UP_ROUTE)}>Save guest progress</button>}
            </div>}
            <div className="modal-foot"><button className="btn btn-gold" onClick={() => { setExitSummary(null); if (openedByAnotherWindow()) window.close(); else navigate('/?play=1'); }}>Back to lobby</button></div>
          </div>
        </div>
      )}
    </div>
  );
}
