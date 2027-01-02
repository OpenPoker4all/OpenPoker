import { tournamentRecovery } from './tournament-recovery.js';
import { rotationHealth } from './rotation-health.js';
import { awaySeatAnnouncements } from './away-seats.js';
import { bountyWonInRun, fixedKnockoutReference, isFixedGgKnockout, reportsFinishBounty } from './pko-bounty-won.js';
import {createPublicProfileStats} from './public-profile.js';
import {completedBounties,completedTournamentResults,completedTargetStackResults} from './completed-tournament-results.js';
import {flipHistoryPot} from './flip.js';
import {flipFlightClosesAt,projectedGoStart} from './flip-flight-clock.js';
import {flipSpectator,flipLobbyTables} from './flip-spectator.js';
import { holdForGoBreak } from './flip-go-break.js';
import {GoDeal} from './flip-go-deal.js';
import {attachGoBustGroups,saveGoBustGroup} from './flip-go-bust-history.js';
import {flipGoOpeningLevel} from './flip-go-blinds.js';
import {createPlayRotation,rotationGameplayActive,scheduledFlipFlight} from './play-rotation.js';
import {isFlipGo,createFlipEvents} from './flip-events.js';
import { isShortDeckBounty, entry as playEntry, changeEntry, entryCounts, playPool, bubbleRefund, protectedPlaces, registrationEnd } from './short-deck-bounty.js';
import { settleTargetStack } from './target-stack.js';
import { undealtEntrants } from './target-stack-undealt.js';
import { bindManagedSatelliteTarget } from './satellite-target-admin.js';
import { admittedBySatellite } from './satellite-target.js';
import { withFlipFlightFinishes, completedGoResults, settledGoLadder } from './flip-go-results.js';
import { deckSeatLimit } from './runItMulti.js';
import { blackjackTotal, baccaratTotal, finishBaccarat, settleBlackjack } from './casino-scores.js';
import { withFirstPartyCreator } from './first-party-creator.js';
import { isRed, parseRouletteBets, settleRoulette } from './roulette-bets.js';
import { listRouletteSpins } from './roulette-history.js';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { demoAvailability } from './demo-availability.js';
import { crashPoint, crashAt } from './crash-round.js';
import { randomUUID, randomInt, randomBytes, createHash } from 'node:crypto';
import net from 'node:net';
import { WebSocketServer } from 'ws';
import { dropSlowReaders, MAX_UNSENT_BYTES, startHeartbeat } from './websocket-heartbeat.js';
import { createAcademy } from './academy/service.js';
import { guestLogin } from './guest-login.js';
import {
  db, DATA_DIR, RESTORE_RESULT, checkPassword, addTransaction, addTransactionEx, buyInsuredSpinSeat, spinEntryAmount, settleWager, settleRouletteSpin, buyOceanItem, usesFormatPlayWallet, settleGoDeal, payBattleEnvelope, buyTrophy, forgeTrophy, trophyCase, buyTournamentReload, reloadsUsed, registerTournamentEntry, refundTournamentEntry, refundTournamentEntries, refundUnderfilledTournament, forfeitTournamentEntry, recordTournamentPrize, awardRunStamp, satelliteRunKey, awardSatelliteTicket, retrySatelliteSeats, createAccountWithSession, newSession, userByToken, sessionHash,
  publicUser, getSetting, setSetting, refundOpenSessions, getClaim, claimReward, bumpMission, setMissionDone, missionPeriodKey,
  carriesBounty, upgradeGuestAccount,
} from './db.js';
const PUBLIC_PROFILE_STATS=createPublicProfileStats(db);
const BOT_LEARNING = createStoredBotLearning(db);
const BOT_LEARNING_FLUSH_MS = 60_000;
setInterval(() => {
  try { BOT_LEARNING.flush(); } catch (err) { console.error('bot learning not saved, will retry', err); }
}, BOT_LEARNING_FLUSH_MS).unref();
import { createProductEvents, isBotOnlyHand } from './product-events.js';
import { createHandRetention, BOT_HAND_PRUNE_EVERY_MS } from './hand-retention.js';
import { createBotRowRetention } from './bot-row-retention.js';
import { createSharedSeats, SHARED_SEATS_CHECK_MS } from './shared-seats.js';
import { isOverdueChipEvent, isStaleEmptyEvent } from './stale-empty-event.js';
import { listStuckFlows } from './admin-stuck-flows.js';
import { PokerTable } from './table.js';
import { normalizeAvatar } from './avatar.js';
import { BRAND_SLOTS, startupCardSeconds } from './startup-card.js';
import { macAppUrl } from './mac-app.js';
import { rotationBotProfile, renameLegacyRotationBots } from './rotation-bot-profile.js';
import { makeDeck, shuffle, cardStr } from './poker.js';
import {
  resolveInside, SECURITY_HEADERS, HTML_CSP, createRateLimiter,
} from './security.js';
import { toInt, toStrictInt, cleanNick, cleanGrantReason, GRANT_REASON, parseTableConfig, parseTableId, parseGroupKey, isRushGame, ACTION_SECONDS } from './validate.js';
import { createStoredBotLearning } from './bot-learning.js';
import { createHandHistoryStore } from './hand-history-store.js';
import { createSessionHands, SESSION_GAP_MS } from './session-hands.js';
import { spinSlots, slotGame, slotCatalog, slotRules } from './slots.js';
import { slotBestToday } from './slot-best-today.js';
import { slotMemo } from './slot-memo.js';
import { closeSpinSession, settleSpinPayout, settleSpinInsurance, refundSpinInsurance } from './spin-ledger.js';
import { publicSpinProduct } from './spin-products.js';
import {
  addChipsLimits, cancelPendingTopUp, refundPendingTopUp, topUpWaitsForDeal, removeChips, setAutoReduce,
  setPendingTopUp, settleBeforeDeal, noteTopUpApplied, topUpRequestError,
} from './chip-moves.js';
import { TournamentRoom } from './tournament-room.js';
import { checkPasswordAsync, createPasswordTurns, hashPasswordAsync } from './password-work.js';
import { MAX_FLIGHTS, MAX_TOURNAMENT_PLAYERS, PLAYER_LIMIT_ERROR, TOURNAMENT_SEATS, playerLimit } from './tournament-capacity.js';
import { bountyMode as genericBountyMode, bountyPart, bountyLedger, mysteryField } from './funded-bounties.js';
import { addonBreak, addonPurchasable, commitReload, reloadDescriptor, reloadOffer, reloadRules, usesGgReloadControls, usesLegacyAddonBreak } from './tournament-reloads.js';
import { mttDealAward } from './mtt-deal.js';
import { bubblePlace, flightTableId, ordinal, paidPlaces, payoutTable, prizePoolOf, tournamentTableIds } from './tournament.js';
import * as waitlist from './waitlist.js';
import { ensureWaitlistTable, loadWaitlist, saveWaitlist, WAITLIST_NOT_SAVED, WaitlistNotSavedError } from './waitlist-store.js';
import { keepWaitingQuotes, quoteFor, withQuote } from './waitlist-quotes.js';
import { publicCash, seedCashBots, botFillCount, evictableBotSeat, holdsLiveCards, releaseBotsForWaiting, waitingFor } from './bot-seats.js';
import { staleHandError, staleTurnError } from './action-version.js';
import { clockLowEnough } from './timeBankCards.js';
import { canCloseIdleTable } from './idle-close.js';
import { invalidOptionFlag } from './option-flags.js';
import { awayChanges, shouldSitBackIn } from './away.js';
import { waitingForTable } from './sitOut.js';
import { RESERVATION_KINDS, pendingLeaves, sitOutEverywhere } from './reservations.js';
import { buildRushPools, createRushLobby } from './rush-lobby.js';
import { createRecentWinners } from './recent-winners.js';
import { createTableStats } from './table-stats.js';
import { createDailyLeaderboard, leaderboardStake, pointEarners } from './dailyLeaderboard.js';
import { NOTICE_DAYS, prizeEvent, prizeNoticeItem } from './daily-leaderboard-notice.js';
import { createPlayerLabels, normalizeNoteColor } from './player-labels.js';
import { createPlayerNotes } from './player-notes.js';
import { createPropBets, PropBetError, PROP_BET_RULES } from './prop-bets.js';
import { lobbyOccupancy } from './lobby-occupancy.js';
import { tableExitSummary } from './table-exit-summary.js';
import { checkDeposit, depositedToday, depositLimits, rebuyReference } from './play-money.js';
import { RELOAD_CEILING, TROPHIES, checkForge, checkReload, checkTrophyBuy, forgeRecipe, reloadRoom, trophyById, trophyFunds } from './trophies.js';
import { loadTimeBank, saveTimeBank } from './time-bank-store.js';
import { spinInfo, isSpinStake } from './spin.js';
import { createLeaderboard, parseMetric, LEADERBOARD_METRICS } from './leaderboard.js';
import { createWaitlistRoutes, queueTarget } from './waitlist-http.js';
import { createChatService, createChatStore, dealerActionText, dealerBoardTexts, dealerResultText, dealerStartText } from './chat.js';
import { runResultAt } from './handPacing.js';
import { createAdminChatRoutes } from './admin-chat.js';
import { createOperatorListener } from './operator-listener.js';
import { clientNetwork, createMessageBudget, createRequestBudget, createSocketCounter, LIMITS, STREAMS_PER_NETWORK, STREAMS_PER_USER } from './request-limits.js';
import { createAccountRecovery } from './account-recovery.js';
import { createAccountEmail } from './account-email.js';
import { createAccountEmailRoutes } from './account-email-routes.js';
import { createMailer } from './mailer.js';
import { createAdminAuditRoute, csvField } from './admin-audit.js';
import { createAdminBackupRoute } from './admin-backup.js';
import { parseBanner, parseMission } from './admin-content.js';
import { backfillHandIndex, createAdminHandsRoute, ensureHandIndex, storedHand } from './admin-hands.js';
import { needsConfirmedLogin } from './control-actions.js';
import { createHostRequests, createHostRoutes } from './admin-host.js';
import { createReleaseHealth } from './release-health.js';
import { createIssueLimits, dailyLimitFrom } from './control-issue.js';
import { createJournal, JOURNAL_NAME } from './control-journal.js';
import { CONFIRM_REFUSAL, CONFIRM_ROUTE, createConfirmLogin, createRecentLogins } from './control-login.js';
import { eventPromise, missionPromise } from './control-promises.js';
import { createApprovals } from './control-approvals.js';
import { CLOSE_CHECK_MS, createDailyClose } from './daily-close.js';
import { FIRST_SCAN_MS, SCAN_EVERY_MS, createFairPlay, ensureFairPlay } from './fair-play.js';
import { createSanctions } from './sanctions.js';
import { createCampaigns } from './campaigns.js';
import { ensureWalletIndex, newestOfEachWallet } from './wallet-history.js';
import { createAnalyticsRoute } from './analytics-read.js';
import { createBroadcasts } from './broadcasts.js';
import { createCampaignRoutes } from './campaigns-http.js';
import { HAND_WHOLE_CHIPS } from './chip-units.js';
import { eloLadder } from './elo-ladder.js';
import { dailyGiftOpen } from './welcome-bonus.js';
import { createUndoRoute, withUndo } from './control-undo.js';
import { changedFields, createReadLog, protectAuditLog, TABLE_FIELDS, TOURNAMENT_FIELDS } from './admin-history.js';
import { createAdminRestoreRoute, ROUTE as RESTORE_ROUTE } from './admin-restore.js';
import { createAdminSnapshotRoutes, DEFAULT_RETENTION, RETENTION_SETTING } from './admin-snapshots.js';
import { createAdminFindRoute } from './admin-find.js';
import { createAdminTimelineRoute } from './admin-timeline.js';
import { createAdminVersionsRoute } from './admin-versions.js';
import { ensureAuditTargets, indexAuditTargets } from './audit-targets.js';
import { createAdminTableDuplicateRoute } from './admin-table-duplicate.js';
import { buildHealthSummary, buildPlatformReport } from './admin-platform.js';
import { normalizeStartupGrace, startupDeadline, startupHoldConfigured, startupHoldReleased } from './startup-grace.js';
import { advanceRoomLevel } from './tournament-controls.js';
import { createSweepAttempts } from './tournament-sweep-attempts.js';
import { TournamentRoomOwner, holdsActiveFlight } from './tournament-room-owner.js';
import { commitMysteryDraw, deleteRoomSnapshot, loadRoomSnapshot, oneStep, saveRoomSnapshot } from './tournament-state.js';
import { breakSchedule, breakState } from './tournament-clock.js';
import {flipRunningLobby} from './flip-running-lobby.js';
import { flipFinishedLobby } from './flip-finished-lobby.js';
import { hasWholeChips } from './chip-units.js';
import { finishAmount, finalStandings, lastResult, keepFinalStandings, recordStandings } from './final-standings.js';
import { baseBlinds, levelMinutes, tournamentGame, tournamentLobby } from './tournament-lobby.js';
import {
  ggTournamentDescriptorPatch,
  getReentryRecord,
  upsertReentryRecord,
  parseStartStacks,
  countUserLiveTournamentSeats,
  recordPhaseQualifier,
  loadResolvedPhaseQualifiers,
  recordPhaseFunding,
  phaseFundingTotal,
  phaseRunKey,
  claimPhaseEntries,
  releasePhaseEntries,
  rollIntoPoolOnce,
  recordRunReceipt,
  runReceiptAmount,
} from './gg-tournament-catalog.js';
import { chipLeaders } from './chip-leaders.js';
import { createSeatCountryFiller } from './seat-country-fill.js';
import { reentryOffer, reentryInviteWaived } from './reentry-offer.js';
import { organizerPhaseSettings, organizerTournamentColumns, organizerTypeSupport, satelliteTargetProblem } from './organizer-tournament-types.js';
import {
  MAX_CONCURRENT_TOURNAMENT_TABLES,
  fieldCanStart,
  minimumField,
  outstandingBounty,
  canUnregisterEntry,
  computeCancellationRefunds,
  ggEarlyBirdBonusChips,
  ggBubbleProtectedPlaces,
  ggPayoutTable,
  ggPrizePool,
} from './gg-tournament-rules.js';
import { commitCancellation, legacyDealSettlement, runningCancellationRefunds, shareUnpaidBounty } from './tournament-cancel.js';
import { ecosystemSnapshot } from './ecosystem-plugins.js';
import { createMarketplaceAutomation } from './marketplace-automation.js';
import { getSlotPlugin, listSlotPlugins, spinSlotPlugin, verifySlotPluginRtp } from './slot-plugin-sdk.js';
import { createWorldBridge } from './world-bridge.js';
import { createClubSubscriptions } from './club-subscriptions.js';
import { SHOWCASE_FORMATS, SHOWCASE_RULES, isShowcaseId, planShowcase, showcaseRegistrants } from './showcase-tournaments.js';
import { pickTvTables, tvView } from './tv.js';
import { crownCertificates, crownWins, initSundayCrown, publishSundayCrowns, enableSundayCrown, recordCrownPlaces, upcomingSundayCrowns } from './sunday-crown.js';
import { createHouseBots, houseBotTarget } from './house-bots.js';
import { canTopUpWithBots, houseEventAction, isHouseEvent, nextDailyStart } from './tournament-recurrence.js';
import { isMysteryBattle, mysteryBattleDescriptor, mysteryBattlePayouts, tagMysteryBattleHand, mysteryBattleBountyActive, settledBattleBounty, MYSTERY_BATTLE_ENVELOPES, MYSTERY_BATTLE_RULES } from './mystery-battle-runtime.js';
import { mysteryBattleAwards } from './mystery-battle-settlement.js';

import { createAdminTransactionsRoute } from './admin-transactions.js';
import { createAdminUsersListRoute, parseUsersQuery, whereClause as usersWhere, parseLimit as usersPageLimit, parseOffset as usersPageOffset } from './admin-users-list.js';
import { createAdminSettingsRoute } from './admin-settings.js';
import { createAdminProvisioningRoute } from './admin-provisioning.js';
import { createAdminNervixPayRoutes, readNervixPayRuntimeConfig } from './admin-nervixpay.js';
import { createAdminOrganizersRoutes } from './admin-organizers.js';
import { createAdminCreatorsRoutes } from './admin-creators.js';
import { createAdminCasinoRoutes, checkCasinoGameAllowed, readCasinoConfig } from './admin-casino.js';
import { createAdminSupportRoutes } from './admin-support.js';
import { createSupportRequestRoutes } from './support-requests.js';
import { listDirectThreads, markDirectRead, parseBeforeParam, parseReadRange, readDirectThread } from './direct-messages.js';
import { createMarketplaceRoutes } from './marketplace.js';
import { createGitHubStarRoutes } from './github-star.js';
import { createMarketplaceCommerce } from './marketplace-commerce.js';
import { createContributorSubmissions, createContributorRoutes } from './contributor-submissions.js';
import { previewRake } from './rake-lab.js';
import { createManagementPolicy, privateSpinConfig, tableManagementProduct } from './management-plugins.js';
import { createGamingo } from './gamingo.js';
import { clubLibrary, clubOrders } from './club-library.js';
import { createGamingoSandboxProvider, createGamingoFunProvider } from './gamingo-provider.js';
import { createGamingoRoutes } from './gamingo-routes.js';
import { createManagementRoutes } from './management-routes.js';
import { createOrganizerBilling } from './organizer-billing.js';
import { createSqueeze3dRoutes } from './squeeze-3d.js';
import { createOrganizerBillingRoutes } from './organizer-billing-routes.js';
import { cashRakeConfig, rakeNoticeFor, validateCashRake } from './cash-rake.js';
import { validExchangeTotal } from './club-entry-price.js';
import { hasOpenClubPaymentReview, reconcileClubPayments } from './club-payment-review.js';
import { CHECKOUT_NETWORK, CHECKOUT_TOKEN } from './checkout-asset.js';
import { clubEntryConnections, createClubEntryProvider, verifyClubEntryPayment, clubEntryCheckoutUrl } from './club-entry-provider.js';
import { createClubEntryLedger } from './club-entry-ledger.js';
import { randomUUID as clubOrderKey } from 'node:crypto';
import { clubAccessSql } from './club-free-week.js';
import { createClubEventResults } from './club-event-results.js';
import { createOrganizerClubs } from './organizer-clubs.js';
import { createTenantSubdomains, isAllowedTenantHost, parseTenantHost } from './tenant-subdomains.js';
import { clubSiteResponses } from './club-site-branding.js';
import {
  appendSetCookieHeader,
  buildClearSessionCookies,
  buildSessionCookie,
  cookieTokenFrom,
  tokenFrom as sessionTokenFrom,
} from './session-cookie.js';
import { createDiamonds } from './diamonds.js';
import { DIAMOND_PLUGIN_ID } from './diamond-plugin.js';
import { createDiamondRoutes } from './diamond-routes.js';
import { createOrganizerChips } from './organizer-chips.js';
import { createNervixPayConnections } from './nervixpay-connections.js';
import { createNervixPayConnectionRoutes } from './nervixpay-connection-routes.js';
import { playerChipSales } from './player-chip-sales.js';
import { diamondSwitch, paidClubEntrySwitch, refusePaidClubEntry } from './club-payment-switches.js';
import { createOrganizerFunding } from './organizer-funding.js';
import { createOrganizerFundingProviders } from './organizer-funding-provider.js';
import { createOrganizerFundingRoutes } from './organizer-funding-routes.js';
import { pickUpOrganizerPayments } from './organizer-payment-pickup.js';
import { createOrganizerSessionCredit } from './organizer-session-credit.js';
import { createOrganizerSessionCreditRoutes } from './organizer-session-credit-routes.js';
import { createOrganizerChipEvents } from './organizer-chip-events.js';
import { organizerSpinOutcome } from './organizer-spin-prizes.js';
import { createOrganizerChipSpin } from './organizer-chip-spin.js';
import { createOrganizerSpinTickets } from './organizer-spin-tickets.js';
import { createOrganizerChipRoutes } from './organizer-chip-routes.js';
import {flipGoPrizes,skippedFlipPrizes} from './flip-go-prizes.js';
import {createGoPrizeTables} from './flip-go-prize-tables.js';
import { flipEntrySummary, flipFlights, paidFlipPrizePool, registerFlipPlayStacks, registerFlipPlayFlights, refundFlipPlayEntries } from './flip-play-money.js';
import { chipEventRevision, canRestoreChipEvent, pauseChipEvent } from './organizer-chip-checkpoint.js';
import * as adminWaitlist from './admin-waitlist.js';
import { setAdminRole } from './admin-roles.js';
import { mayModerate, setStaffRole, STAFF_KEY_REFUSED, STAFF_REFUSED, staffHand, staffMayAct, staffMayCall, staffMayUseKey, isStaffExport, staffEntryRefusal, staffEventRefusal } from './admin-staff.js';
import { createStaffAccessRoute, endStaffAccess, staffReviewsDue } from './staff-access.js';
import { setUserFields } from './admin-user-edit.js';
import { BATTLE_ROYALE_GAME, BATTLE_ROYALE_UNAVAILABLE, isBattleRoyale } from './battleroyale.js';
import { CASHDROP_SETTING_KEYS, createCashDropLedger, createRushPool, readCashDropConfig, rushSeatElsewhere } from './rush-pool.js';
import { JACKPOT_SEED, jackpotAccrual } from './badBeat.js';
import { countOnline, createPresence } from './online-count.js';
import { parseByteRange } from './byte-range.js';
import { playMoneyBet, oceanPoints, oceanGems } from './ocean-progress.js';
import { OCEAN_LADDER, oceanTierFor, GEM_VOUCHERS } from './ocean-tiers.js';
import { expireTickets, listTickets, findUsableTicket, ticketLookup } from './typed-tickets.js';
import { negotiateEncoding, isCompressible, staticCacheControl, keepInTournamentList, compressBody, compressBodyAsync, MIN_COMPRESS_BYTES } from './http-performance.js';

import { writeTogether, writeWithoutWaiting } from './write-groups.js';
import { createTablePatches } from './state-patch.js';
import { onceATurn } from './once-a-turn.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 5198);
const WHEEL_PRIZES = Object.freeze([0, 500, 1000, 2500, 5000, 10000, 25000, 100000]);
const APP_DIR = path.join(__dirname, '..');

function localPort() {
  return server.address()?.port || PORT;
}

function configuredHosts() {
  const port = localPort();
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  const origins = hosts.map((h) => `http://${h}`);
  if (process.env.GGPOKER_DEV === '1') {
    hosts.push('127.0.0.1:5199', 'localhost:5199');
    origins.push('http://127.0.0.1:5199', 'http://localhost:5199');
  }
  for (const raw of [process.env.GGPOKER_PUBLIC_ORIGIN, process.env.GGPOKER_ADMIN_ORIGIN]) {
    if (!raw) continue;
    try {
      const u = new URL(raw);
      hosts.push(u.host.toLowerCase());
      origins.push(u.origin.toLowerCase());
    } catch { /* ignore malformed config */ }
  }
  for (const raw of String(process.env.GGPOKER_ALLOWED_HOSTS || '').split(',')) {
    const host = raw.trim().toLowerCase();
    if (!host) continue;
    hosts.push(host);
    origins.push(`https://${host}`);
  }
  return { hosts: [...new Set(hosts)], origins: [...new Set(origins)] };
}

function originAllowed(req) {
  const { hosts, origins } = configuredHosts();
  const host = String(req.headers.host || '').toLowerCase();
  const tenantAllowed = isAllowedTenantHost(host);
  if (!hosts.includes(host) && !tenantAllowed) return false;
  const origin = req.headers.origin;
  if (!origin) return true;
  const normalizedOrigin = String(origin).toLowerCase();
  if (origins.includes(normalizedOrigin)) return true;
  if (tenantAllowed && normalizedOrigin === `https://${host}`) return true;
  return false;
}

function canonicalIp(raw) {
  const ip = String(raw || '').trim();
  if (net.isIP(ip) === 4) return ip;
  if (net.isIP(ip) !== 6 || ip.includes('%')) return null;
  const normalized = new URL('http://[' + ip + ']').hostname.slice(1, -1);
  const mapped = /^::ffff:([0-9a-f]+):([0-9a-f]+)$/.exec(normalized);
  if (!mapped) return normalized;
  return mapped.slice(1).flatMap(word => [parseInt(word, 16) >>> 8, parseInt(word, 16) & 255]).join('.');
}

const trustedPeers = new Set(process.env.GGPOKER_TRUST_PROXY === '1'
  ? String(process.env.GGPOKER_TRUSTED_PROXY_IPS || '').split(',').map(canonicalIp).filter(Boolean) : []);

function requestIp(req) {
  const peer = canonicalIp(req.socket.remoteAddress);
  const forwarded = req.headers['x-forwarded-for'];
  if (!trustedPeers.has(peer)) return forwarded === undefined ? peer : null;
  const hops = String(forwarded || '').split(',');
  for (let i = hops.length - 1; i >= 0; i--) {
    const hop = canonicalIp(hops[i]);
    if (!trustedPeers.has(hop)) return hop;
  }
  return null;
}

const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1']);

/**
 * Key for the per-client abuse limits, or null when the request is the operator's own machine:
 * a direct loopback connection with no proxy header (desktop app, local dev, the test suite).
 * Anything that came through the public proxy is keyed by the client IP the proxy reports.
 */
function abuseClientKey(req) {
  const ip = requestIp(req);
  if (LOOPBACK_ADDRESSES.has(ip) && req.headers['x-forwarded-for'] === undefined) return null;
  return clientNetwork(ip || canonicalIp(req.socket.remoteAddress) || 'unknown');
}

function positiveIntEnv(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

function ipMatches(ip, rule) {
  const clean = String(rule || '').trim();
  if (!clean) return false;
  if (clean === '*') return true;
  if (clean === ip) return true;
  if (!clean.includes('/')) return false;
  const [base, bitsRaw] = clean.split('/');
  if (net.isIP(ip) !== 4 || net.isIP(base) !== 4) return false;
  const bits = Number(bitsRaw);
  if (!Number.isInteger(bits) || bits < 0 || bits > 32) return false;
  const toInt = (v) => v.split('.').reduce((n, part) => ((n << 8) + Number(part)) >>> 0, 0);
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (toInt(ip) & mask) === (toInt(base) & mask);
}

const operatorTlsDir = process.env.GGPOKER_ADMIN_TLS_DIR;
let operatorListener;
function adminNetworkAllowed(req) {
  if (operatorTlsDir) return Boolean(operatorListener?.holderOf(req));
  if (process.env.NODE_ENV === 'production') return false;
  const rules = String(process.env.GGPOKER_ADMIN_ALLOW || '').split(',').map(s => s.trim()).filter(Boolean);
  if (!rules.length) return true;
  const ip = requestIp(req);
  return Boolean(ip) && rules.some((rule) => ipMatches(ip, rule));
}
const DIST = path.join(APP_DIR, 'dist');
const CLUB_SITE = clubSiteResponses();
const PUBLIC = path.join(APP_DIR, 'public');
const VERSION_FILE = path.join(DIST, 'version.json');

/**
 * The build identity written by the client build (dist/version.json).
 * The web client compiles the same values in; a mismatch means the client is
 * stale and the update gate forces a reload. Falls back to package.json for
 * test/dev runs where no bundle was built.
 */
function appVersionInfo() {
  try {
    const data = JSON.parse(fs.readFileSync(VERSION_FILE, 'utf8'));
    if (data && typeof data.version === 'string' && typeof data.build === 'string') return data;
  } catch { /* no build output */ }
  let version = '1.0.0';
  try {
    version = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'package.json'), 'utf8')).version || version;
  } catch { /* keep the default */ }
  return { version, build: 'dev', time: null };
}

// How long a seat is held for a player whose connection dropped before they are cashed out.
const DISCONNECT_GRACE_MS = Number(process.env.GGPOKER_DISCONNECT_GRACE_MS || 60_000);
// Always-on bot demo tournaments (see showcase-tournaments.js). The env var is the default;
// a SuperAdmin can switch them on or off at runtime with the showcase_tournaments setting.
const SHOWCASE_SETTING = 'showcase_tournaments';
const SHOWCASE_ENV_DEFAULT = process.env.GGPOKER_SHOWCASE_TOURNAMENTS === '1';
const showcaseEnabled = () => getSetting(SHOWCASE_SETTING, SHOWCASE_ENV_DEFAULT) === true;
const TOURNAMENT_SCHEDULER_MS = Math.max(50, Number(process.env.GGPOKER_TOURNEY_SCHEDULER_MS || 15_000));
const STARTUP_GRACE_MS = normalizeStartupGrace(process.env.GGPOKER_TOURNEY_STARTUP_GRACE_MS);
const STARTUP_READY_AT = startupDeadline(Date.now(), process.env.GGPOKER_TOURNEY_STARTUP_GRACE_MS);
const STARTUP_HOLD_FILE = process.env.GGPOKER_TOURNEY_STARTUP_HOLD_FILE || '';
let startupReleaseLatched = !startupHoldConfigured(STARTUP_HOLD_FILE);
// Coverage must wait until the startup hold and room restoration both finish.
let startupTournamentRoomsRestored = false;
const refreshStartupRelease = () => {
  startupReleaseLatched = startupHoldReleased({ now: Date.now(), deadline: STARTUP_READY_AT,
    holdConfigured: startupHoldConfigured(STARTUP_HOLD_FILE),
    fileExists: !!STARTUP_HOLD_FILE && fs.existsSync(STARTUP_HOLD_FILE), released: startupReleaseLatched });
  return startupReleaseLatched;
};
export const startupMaintenance = () => !refreshStartupRelease() || Date.now() < STARTUP_READY_AT;
export const startupAwaitingRelease = () => startupHoldConfigured(STARTUP_HOLD_FILE) && !refreshStartupRelease();
// Seat-offer hold for wait-listed players (OpenPlayers design: 30 s). Tests shorten it.
const WAITLIST_HOLD_MS = Number(process.env.GGPOKER_WAITLIST_HOLD_MS || waitlist.HOLD_MS);
const WAITLIST_SWEEP_MS = 1000;
const HAND_HISTORY_LIMIT = 60;
const MAX_BET = 1_000_000;
const MIN_BET = 10;
// Sic Bo total bets, stake included. A flat 12x on every middle total paid out more than it took in.
const SICBO_TOTAL_PAYS = Object.freeze({
  4: 61, 17: 61, 5: 31, 16: 31, 6: 18, 15: 18, 7: 13, 14: 13, 8: 9, 13: 9, 9: 7, 12: 7, 10: 7, 11: 7,
});
// Sign-in and sign-up need only a few short fields.
const AUTH_BODY_MAX_BYTES = 16 * 1024;
// The longest name an account can have: a nickname set by an administrator (admin-provisioning.js).
const LOGIN_NAME_MAX_LENGTH = 80;
// Failed sign-ins count for the account and the network together, so a stranger cannot lock the owner out.
const loginLimiter = createRateLimiter(LIMITS.loginPerClient);
const loginAccountLimiter = createRateLimiter(LIMITS.loginPerAccount);
const passwordCheckLimiter = createRateLimiter(LIMITS.passwordCheck);
const directMessageLimiter = createRateLimiter(LIMITS.directMessage);
const reportLimiter = createRateLimiter(LIMITS.report);
const profileLimiter = createRateLimiter(LIMITS.profile);
const friendRequestLimiter = createRateLimiter(LIMITS.friendRequest);
const requestBudget = createRequestBudget();
// Per-IP limits on the public auth routes: sign-ups mint a welcome balance, and failed logins
// spread across many accounts would otherwise never trip the per-account limiter.
const registerLimiter = createRateLimiter({ limit: positiveIntEnv('GGPOKER_REGISTER_LIMIT_PER_HOUR', 5), windowMs: 60 * 60_000 });
const loginIpLimiter = createRateLimiter({ limit: positiveIntEnv('GGPOKER_LOGIN_IP_LIMIT', 30), windowMs: 15 * 60_000 });
const chatLimiter = createRateLimiter({ limit: 6, windowMs: 5_000 });
// Wait-list joins and leaves per player (OpenPlayers choice: generous for clicks, blocks scripted spam).
const waitlistLimiter = createRateLimiter({ limit: 10, windowMs: 10_000 });

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

function json(res, code, obj) {
  const body = Buffer.from(JSON.stringify(obj));
  const headers = { ...SECURITY_HEADERS, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
  // Lobby lists run to megabytes; phones on mobile data feel every byte.
  const encoding = body.length >= MIN_COMPRESS_BYTES ? negotiateEncoding(res.req?.headers['accept-encoding']) : null;
  if (!encoding) { res.writeHead(code, headers); return res.end(body); }
  res.writeHead(code, { ...headers, 'content-encoding': encoding, vary: 'Accept-Encoding' });
  res.end(compressBody(body, encoding));
}

async function readRawBody(req, maxBytes = 1_048_576) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > maxBytes) throw Object.assign(new Error('Body too large'), { status: 413 });
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** The same for the long lobby lists: compressed off the main thread, so no table waits for it. */
async function jsonLarge(res, code, obj) {
  const body = Buffer.from(typeof obj === 'string' ? obj : JSON.stringify(obj)); // a string is JSON already
  const encoding = negotiateEncoding(res.req?.headers['accept-encoding']);
  const headers = { ...SECURITY_HEADERS, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
  if (!encoding || body.length < MIN_COMPRESS_BYTES) { res.writeHead(code, headers); return res.end(body); }
  const compressed = await compressBodyAsync(body, encoding);
  res.writeHead(code, { ...headers, 'content-encoding': encoding, vary: 'Accept-Encoding' });
  res.end(compressed);
}

/** Bodies of admin requests, read before the handler runs (see the /api/admin gate). */
const ADMIN_BODIES = new WeakMap();

/** `strict` refuses a body that is not a JSON object (or null) instead of reading it as empty, which would save defaults. */
async function readBody(req, maxBytes = 8 * 1024 * 1024, { strict = false } = {}) {
  if (ADMIN_BODIES.has(req)) return ADMIN_BODIES.get(req);
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > maxBytes) {
      const err = new Error('Request body too large');
      err.status = 413;
      throw err;
    }
    chunks.push(c);
  }
  if (!chunks.length) return {};
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* handled below */ }
  if (strict && (body === undefined || typeof body !== 'object' || Array.isArray(body))) {
    throw Object.assign(new Error('The request could not be read. Nothing was changed.'), { status: 400 });
  }
  return body ?? {};
}

/** Whether anyone ever entered, played or was paid by this event. */
function hasTournamentHistory(id) {
  return ['hands', 'transactions', 'tourney_regs', 'organizer_chip_tickets'].some((table) => db.prepare(`SELECT 1 FROM ${table} WHERE tournament_id = ? LIMIT 1`).get(id));
}

function idempotentReference(req, body, prefix) {
  const key = String(req.headers['idempotency-key'] || body?.idempotencyKey || body?.reference || '').trim();
  return key ? `${prefix}:${key}` : null;
}

/** The result a rebuy/add-on decision already gave, or null (see tourney_reload_receipts). */
function reloadReceipt(userId, reference) {
  if (!reference) return null;
  const row = db.prepare('SELECT result FROM tourney_reload_receipts WHERE user_id = ? AND reference = ?').get(userId, reference);
  return row ? JSON.parse(row.result) : null;
}

/** Inside the purchase transaction: the decision's receipt, rolled back with it. */
function saveReloadReceipt(userId, reference, result) {
  if (!reference) return;
  db.prepare('INSERT INTO tourney_reload_receipts (user_id, reference, result, created_at) VALUES (?, ?, ?, ?)').run(userId, reference, JSON.stringify(result), Date.now());
}

function transactionByReference(userId, reference) {
  if (!reference) return null;
  return db.prepare('SELECT * FROM transactions WHERE user_id = ? AND reference = ?').get(userId, reference);
}

function tokenFrom(req, opts) {
  return sessionTokenFrom(req, { baseDomain: tenantSubdomains?.baseDomain, ...opts });
}

function requestCookieToken(req) {
  return cookieTokenFrom(req, { baseDomain: tenantSubdomains?.baseDomain });
}

function setAuthSessionCookie(req, res, token) {
  if (!token) return;
  appendSetCookieHeader(res, buildSessionCookie(token, req, { baseDomain: tenantSubdomains?.baseDomain }));
}

function clearAuthSessionCookies(req, res) {
  appendSetCookieHeader(res, buildClearSessionCookies(req, { baseDomain: tenantSubdomains?.baseDomain }));
}

const PRESENCE = createPresence();
const academy = createAcademy(db);
setInterval(() => academy.flush().catch(() => console.warn('Academy delivery worker failed')), 5000).unref();
setInterval(() => academy.clean(), 3600000).unref();

function requireUser(req, res, { allowCookie = true } = {}) {
  const u = userByToken(tokenFrom(req, { allowCookie }));
  if (!u) { json(res, 401, { error: 'unauthorized' }); return null; }
  PRESENCE.touch(u.id);
  if (u.banned) { json(res, 403, { error: 'account banned' }); return null; }
  return u;
}

function requireAdmin(req, res) {
  if (!adminNetworkAllowed(req)) { json(res, 403, { error: 'Admin access is restricted' }); return null; }
  const u = requireUser(req, res, { allowCookie: false });
  if (!u) return null;
  const key = operatorListener?.holderOf(req);
  if (key && !key.owner && !staffMayUseKey(u, key.userId)) { json(res, 403, { error: STAFF_KEY_REFUSED }); return null; }
  if (u.is_admin) return u;
  const role = u.staff_role && endStaffAccess() ? db.prepare('SELECT staff_role FROM users WHERE id = ?').get(u.id)?.staff_role : u.staff_role;
  if (!role) { json(res, 403, { error: 'admin only' }); return null; }
  const url = new URL(req.url, 'http://localhost');
  const refusal = !staffMayCall(role, req.method, url.pathname) || isStaffExport(url) ? STAFF_REFUSED : staffEventRefusal(u, req.method, url.pathname);
  if (!refusal) return u;
  json(res, 403, { error: refusal });
  return null;
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.gif': 'image/gif', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.mp4': 'video/mp4', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.ico': 'image/x-icon', '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

// Static files are compressed once per build and encoding, asynchronously, then served from memory.
const COMPRESSED_STATIC = new Map();
function compressedStatic(file, stat, encoding) {
  const key = `${encoding}:${file}`;
  const hit = COMPRESSED_STATIC.get(key);
  if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return hit.body; // null while building
  COMPRESSED_STATIC.set(key, { mtimeMs: stat.mtimeMs, size: stat.size, body: null });
  fs.promises.readFile(file)
    .then((raw) => compressBodyAsync(raw, encoding, { best: true }))
    .then((body) => { const now = COMPRESSED_STATIC.get(key); if (now?.mtimeMs === stat.mtimeMs) now.body = body; })
    .catch((error) => { COMPRESSED_STATIC.delete(key); console.error('static compression failed', file, error.message); });
  return null;
}

// Warm the compressed copies of the build after start, off the event loop, so the first phones
// after a deploy already get compressed bundles.
setTimeout(() => {
  try {
    const dir = path.join(DIST, 'assets');
    if (!fs.existsSync(dir)) return;
    for (const name of fs.readdirSync(dir)) {
      const file = path.join(dir, name);
      const stat = fs.statSync(file);
      if (!stat.isFile() || stat.size < MIN_COMPRESS_BYTES || !isCompressible(MIME[path.extname(name).toLowerCase()])) continue;
      for (const encoding of ['br', 'gzip']) compressedStatic(file, stat, encoding);
    }
  } catch (error) { console.error('static compression warm-up failed', error.message); }
}, 2000).unref();

function serveFile(req, res, file) {
  const ext = path.extname(file).toLowerCase();
  const stat = fs.statSync(file);
  const headers = {
    ...SECURITY_HEADERS,
    ...(ext === '.html' ? { 'content-security-policy': HTML_CSP } : {}),
    // Extensionless static files are the legal texts (LICENSE): show them, do not download them.
    'content-type': MIME[ext] || (ext === '' ? 'text/plain; charset=utf-8' : 'application/octet-stream'),
    'accept-ranges': 'bytes',
    // The service worker must be revalidated so a deploy can replace it.
    'cache-control': staticCacheControl(file),
  };
  const encoding = !req.headers.range && stat.size >= MIN_COMPRESS_BYTES && isCompressible(headers['content-type'])
    ? negotiateEncoding(req.headers['accept-encoding']) : null;
  // Only a ready compressed copy is used: building one runs on the zlib thread pool, never on the
  // event loop the live tables share, and this request is served uncompressed meanwhile.
  const ready = encoding ? compressedStatic(file, stat, encoding) : null;
  if (ready) {
    res.writeHead(200, { ...headers, 'content-encoding': encoding, vary: 'Accept-Encoding', 'content-length': ready.length });
    return res.end(req.method === 'HEAD' ? undefined : ready);
  }
  const range = ext === '.html' ? null : parseByteRange(req.headers.range, stat.size);
  if (range === 'unsatisfiable') {
    res.writeHead(416, { ...headers, 'content-range': `bytes */${stat.size}`, 'content-length': 0 });
    return res.end();
  }
  if (range) {
    res.writeHead(206, { ...headers, 'content-range': `bytes ${range.start}-${range.end}/${stat.size}`, 'content-length': range.end - range.start + 1 });
    return fs.createReadStream(file, range).pipe(res);
  }
  res.writeHead(200, { ...headers, 'content-length': stat.size });
  fs.createReadStream(file).pipe(res);
}

/* ------------------------------------------------------------------ */
/* lobby data                                                          */
/* ------------------------------------------------------------------ */

/** The figures every page shows: players online, the jackpot and whether the demo sign-in works. */
function lobbySummary() {
  // Offer the demo shortcut only when the advertised credentials actually
  // work: the row can exist with another password (for example a player
  // registered that name), and a dead button is worse than no button.
  const demo = db.prepare('SELECT password FROM users WHERE login = ?').get('DansiDanutz');
  return {
    online: countOnline(wss.clients, PRESENCE.recent()),
    jackpot: getSetting('jackpot', JACKPOT_SEED),
    demoAccount: demoAvailable(demo?.password),
  };
}

/** The lobby except for the viewer's own account and missions. */
function lobbyFor(userId) {
  const tables = lobbyTables(userId);
  return {
    ...sharedLobbySummary(),
    tables,
    rushPools: lobbyRushPools(tables),
    rushLeaderboard: RUSH_LOBBY.leaderboard(),
    banners: db.prepare('SELECT * FROM banners WHERE slot = ? AND enabled = 1 ORDER BY sort').all('home'),
    rushCashDrop: readCashDropConfig(getSetting),
    recentWinners: RECENT_WINNERS.list(),
    settings: { site_name: getSetting('site_name', 'OpenPlayers'), maintenance: getSetting('maintenance', false) },
  };
}
// Most players see the same lobby, so everyone asking at the same moment shares one.
const sharedLobbySummary = onceATurn(lobbySummary);
const sharedLobby = onceATurn(() => JSON.stringify(lobbyFor(null)));

/** Whether this player's table list differs: private tables, queues and reserved seats. */
function hasOwnLobby(userId) {
  if (waitState.offers.some(o => o.userId === userId)) return true;
  for (const { table } of LIVE_TABLES.values()) {
    for (const r of table.reservations.values()) if (r.playerId === userId) return true;
  }
  return waitlist.queuesOf(waitState, userId).length > 0
    || !!db.prepare('SELECT 1 FROM tables WHERE owner_id = ? AND private = 1 AND enabled = 1').get(userId);
}

function lobbyMissions(user) {
  const defs = db.prepare('SELECT * FROM missions WHERE active = 1 ORDER BY sort').all();
  if (!user) return defs.map((m) => ({ ...m, progress: 0, claimed: 0 }));
  const claims = db.prepare("SELECT * FROM player_claims WHERE user_id = ? AND kind = 'mission'").all(user.id);
  const byId = new Map(claims.map((c) => [c.period_key, c]));
  return defs.map((m) => {
    const c = byId.get(missionPeriodKey(m.id));
    return { ...m, progress: c?.progress || 0, claimed: c?.claimed || 0 };
  });
}

/**
 * OpenPlayers.TV: up to four live hands for the home page, as any guest may watch them (public
 * tables and public tournaments only). Shared by every viewer and rebuilt at most once a second.
 */
let tvCache = { at: 0, tables: [] };
function tvTables(now = Date.now()) {
  if (now - tvCache.at < 1000) return tvCache.tables;
  const candidates = [];
  for (const [id, entry] of LIVE_TABLES) {
    const table = entry.table;
    const tournamentId = table.cfg.tournamentId || null;
    if (table.financialError || table.cfg.private || isBattleRoyale(table.cfg.game)) continue;
    if (tournamentId ? (TOURNAMENT_ROOMS.get(tournamentId)?.winner || !canViewTournament(tournamentId, null)) : !tableRow(id)?.enabled) continue;
    const players = table.seats.filter((s) => s.player && !s.player.sittingOut).length;
    candidates.push({ id, live: true, inHand: table.handInProgress(), players, tournamentId, table });
  }
  const tables = pickTvTables(candidates).map((c) => tvView(c.table.snapshotFor(null), {
    kind: c.tournamentId ? 'tournament' : 'cash',
    event: c.tournamentId ? db.prepare('SELECT name FROM tournaments WHERE id=?').get(c.tournamentId)?.name || null : null,
  }));
  tvCache = { at: now, tables };
  return tables;
}

function lobbyTables(userId = null) {
  // Battle Royale is capture-gated (B0): never listed for join, even if a row is re-enabled.
  const rows = db.prepare('SELECT * FROM tables WHERE enabled = 1 AND game != ? AND (COALESCE(private,0) = 0 OR owner_id = ?) ORDER BY sort ASC').all(BATTLE_ROYALE_GAME, userId);
  return rows.map((t) => {
    if (!LIVE_TABLES.has(t.id) && publicCash(t) && !startupMaintenance() && !shuttingDown) getLiveTable(t.id);
    const table = LIVE_TABLES.get(t.id)?.table;
    const { players, bots, seated } = lobbyOccupancy(table, t);
    const heldSeats = table ? table.seats.filter(s => !s.player && table.isHeldFor(s.index, userId)).length : 0;
    const stats = TABLE_STATS(t.id);
    return {
      id: t.id, name: t.name, game: t.game, category: t.category,
      sb: t.sb, bb: t.bb, ante: t.ante, min_buyin: t.min_buyin, max_buyin: t.max_buyin,
      seats: t.seats, speed: t.speed, featured: !!t.featured,
      private: !!t.private, owner_id: t.owner_id || null, chip_economy: !!t.chip_economy,
      ...(t.game === 'spingold' && t.chip_economy ? { rakePercent: t.rake_percent ?? 5 } : {}),
      players, bots, seated, heldSeats,
      groupWait: t.private ? 0 : waitlist.queueSize(waitState, waitlist.groupQueue(waitlist.groupKey(t))),
      // Real queue length and the caller's 1-based position (0 = not queued), from waitlist.js.
      wait: waitlist.queueSize(waitState, waitlist.tableQueue(t.id)),
      myWait: userId ? waitlist.position(waitState, userId, waitlist.tableQueue(t.id)) : 0,
      // Measured from the last 20 recorded hands (table-stats.js), not seeded demo values.
      avgPot: stats.avgPot,
      vpip: stats.vpip,
      handsPerHour: stats.handsPerHour,
      running: LIVE_TABLES.has(t.id),
      pro: isRushGame(t.game),
    };
  });
}

/* ------------------------------------------------------------------ */
/* live tables                                                         */
/* ------------------------------------------------------------------ */

const LIVE_TABLES = new Map(); // id -> { table, clients:Set<ws>, timer }
const chatStore = createChatStore(db);
const handHistory = createHandHistoryStore(db);
const sessionHands = createSessionHands(db);
const chatService = createChatService({ db, getEntry: (id) => LIVE_TABLES.get(id), store: chatStore });
const TOURNAMENT_ROOMS = new Map(); // tournamentId -> TournamentRoom (multi-table flights)
ensureWaitlistTable(db);
// Pure wait-list model state (see waitlist.js), restored from SQLite so queues survive a restart.
let waitState = loadWaitlist(db);
let waitSince = Object.freeze({}); // `queueKey|userId` -> join time, for the admin monitor
const BJ_HANDS = new Map(); // userId -> { deck, player, dealer, bet }
const sessionConnections = new Map();
function trackSessionConnection(token, connection, close) {
  const key = sessionHash(token);
  const set = sessionConnections.get(key) || new Set();
  sessionConnections.set(key, set);
  set.add(close);
  const expiry = db.prepare("SELECT unixepoch(expires_at,'subsec') * 1000 AS ms FROM sessions WHERE token=?").get(key)?.ms;
  let timer;
  function scheduleExpiry() {
    const remaining = Math.ceil(expiry - Date.now());
    if (!(remaining > 0)) return close();
    // A 30-day session exceeds Node's maximum timer delay.
    timer = setTimeout(scheduleExpiry, Math.min(remaining, 2 ** 31 - 1)).unref();
  }
  connection.once('close', () => {
    clearTimeout(timer);
    set.delete(close);
    if (!set.size) sessionConnections.delete(key);
  });
  scheduleExpiry();
}
function revokeSessions(where, ...args) {
  const removed = db.prepare(`DELETE FROM sessions WHERE ${where} RETURNING token`).all(...args);
  closeSessionConnections(removed, false);
  return removed.length;
}
function closeSessionConnections(removed, replaced = true) {
  for (const {token} of removed) {
    for (const close of sessionConnections.get(token) || []) close(replaced);
  }
}

const SSE_CLIENTS = new Map(); // userId -> Set<ServerResponse>
const openStreams = createSocketCounter(STREAMS_PER_NETWORK);
const CRASH_ROUNDS = new Map(); // roundId -> crash round
function closeCrashLoss(round) {
  if (round.status !== 'live') return;
  addTransactionEx(round.userId, 'crash_loss', 0, 'Crash round ended', 'USD', {
    sessionId: round.id, reference: 'crash:end:' + round.id, onDuplicate: 'skip',
  });
  round.status = 'crashed';
}
setInterval(() => {
  const now = Date.now();
  for (const round of CRASH_ROUNDS.values()) {
    try {
      if (round.status === 'live' && crashAt(round.point, now - round.startedAt).crashed) closeCrashLoss(round);
      if (round.status !== 'live' && now - round.startedAt > 120000) CRASH_ROUNDS.delete(round.id);
    } catch (err) { console.error('Crash round settlement failed', round.id, err.message); }
  }
}, 1000).unref();


function eloGame(game) {
  if (game === 'omaha5' || game === 'omaha6') return 'omaha';
  if (game === 'rushplo') return 'rush';
  return ['holdem', 'omaha', 'shortdeck', 'rush'].includes(game) ? game : 'holdem';
}

function notifyUser(userId, payload) {
  const set = SSE_CLIENTS.get(Number(userId));
  if (!set) return;
  const frame = `data: ${JSON.stringify(payload)}\n\n`;
  for (const res of [...set]) writeStream(res, frame);
}
/** One frame to one stream. A stream that stopped reading is closed; the app opens a new one. */
function writeStream(res, frame) {
  if (res.writableLength > MAX_UNSENT_BYTES) res.destroy();
  else res.write(frame);
}
setInterval(() => {
  for (const set of SSE_CLIENTS.values()) for (const res of [...set]) writeStream(res, ': ping\n\n');
}, 25000).unref();

/* ------------------------------ wait lists ------------------------------ */
// The pure model in waitlist.js owns the queues and seat offers; this block applies its
// results to live tables (seat holds) and tells players about offers over WS and SSE.

const holdsFor = (tableId) => waitState.offers.filter((o) => o.tableId === tableId).map((o) => [o.seat, o.userId]);

// Set when a change the server made on its own could not be saved; the sweep saves again.
let waitlistUnsaved = false;
// The model hands back the same state when nothing changed, as when a player who was not waiting
// takes a seat or leaves a table. There is nothing to save then, and a save makes every table wait.
const waitlistIsSaved = (next) => next === waitState && !waitlistUnsaved;

/**
 * A change a player or admin is answered about (joining, leaving, clearing a queue) is saved
 * first, so an answer never reports a change a restart would undo. `alsoWrite` (an admin clear's
 * audit row) goes in the same transaction. If the write fails nothing changes and this throws
 * WaitlistNotSavedError: only then may the answer say nothing changed.
 */
function commitWaitlist(change, alsoWrite = null) {
  const next = keepWaitingQuotes(change);
  if (waitlistIsSaved(next) && !alsoWrite) return;
  const ownTransaction = !db.isTransaction;
  try {
    if (ownTransaction) db.exec('BEGIN IMMEDIATE');
    saveWaitlist(db, next);
    alsoWrite?.();
    if (ownTransaction) db.exec('COMMIT');
  } catch (err) {
    if (ownTransaction && db.isTransaction) db.exec('ROLLBACK');
    throw new WaitlistNotSavedError(err);
  }
  waitlistUnsaved = false;
  applyWaitlist(next);
}

/** A change the server makes on its own (offers, expiry, a closed tab) goes ahead; a failed save is retried. */
function setWaitlist(change) {
  // A Club rake quote lasts as long as its wait (see waitlist-quotes.js).
  const next = keepWaitingQuotes(change);
  if (waitlistIsSaved(next)) return;
  try {
    // Nobody is answered about this change, so the tables do not wait for it.
    writeWithoutWaiting(db, () => saveWaitlist(db, next));
    waitlistUnsaved = false;
  } catch (err) {
    waitlistUnsaved = true;
    console.error('waitlist save', err);
  }
  applyWaitlist(next);
}

function applyWaitlist(next) {
  const before = waitState;
  const touched = new Set([...before.offers, ...next.offers].map((o) => o.tableId));
  waitState = next;
  waitSince = adminWaitlist.trackJoinTimes(waitSince, before, next, Date.now());
  for (const tableId of touched) {
    const table = LIVE_TABLES.get(tableId)?.table;
    if (table) table.setHolds(holdsFor(tableId));
  }
  announceQueueChanges(before, next);
}

/**
 * Tell every player in (or just removed from) a changed queue their new position over
 * the notification stream. Position 0 means they are no longer queued there.
 */
function announceQueueChanges(before, after) {
  for (const queueKey of waitlist.changedQueues(before, after)) {
    const members = new Set([...(before.queues[queueKey] || []), ...(after.queues[queueKey] || [])]);
    const size = waitlist.queueSize(after, queueKey);
    const disconnected = queueKey.startsWith('t:') && LIVE_TABLES.get(queueKey.slice(2))?.waitingDisconnects;
    for (const userId of members) {
      // A later rejoin must not inherit the deadline of an earlier queue entry.
      if (disconnected && !waitlist.position(after, userId, queueKey)) disconnected.delete(userId);
      notifyUser(userId, {
        type: 'waitlist_update', queueKey, ...queueTarget(queueKey),
        position: waitlist.position(after, userId, queueKey), size,
      });
    }
  }
}

function sendToUser(userId, payload) {
  const frame = JSON.stringify(payload);
  for (const client of wss.clients) {
    if (client.readyState === 1 && client.userId === userId) client.send(frame);
  }
}

function announceOffer(offer) {
  const table = LIVE_TABLES.get(offer.tableId)?.table;
  const event = {
    type: 'waitlist_ready', queueKey: offer.queueKey, tableId: offer.tableId, tableName: table?.cfg.name || offer.tableId,
    seat: offer.seat, deadline: offer.deadline, holdMs: offer.holdMs, position: 1,
  };
  sendToUser(offer.userId, { type: 'event', event });
  notifyUser(offer.userId, { ...event, type: 'waitlist_offer' });
}

function announceExpired(offer, reason) {
  const event = { type: 'waitlist_expired', tableId: offer.tableId, seat: offer.seat, ...(reason ? { reason } : {}) };
  sendToUser(offer.userId, { type: 'event', event });
  notifyUser(offer.userId, event);
}

/** Join a table's queue. A Club rake quote is kept with the place, in the same write; throws if it cannot be saved. */
function waitlistJoin(tableId, userId, quote = null) {
  const res = waitlist.join(waitState, userId, { tableId });
  commitWaitlist(res.status === 'queued' && quote ? withQuote(res.state, tableId, userId, quote) : res.state);
  return res;
}

/**
 * Leave a queue; a seat the player was holding is passed to the next player. `answered`: the player
 * is told they left, so the change is saved first and this throws if it cannot be.
 */
function waitlistLeaveQueue(queueKey, userId, { answered = false } = {}) {
  const wasQueued = waitlist.position(waitState, userId, queueKey) > 0;
  const res = waitlist.leave(waitState, userId, queueKey);
  (answered ? commitWaitlist : setWaitlist)(res.state);
  for (const released of res.released) offerSeat(released.tableId, released.seat);
  return wasQueued || res.released.length > 0;
}

function waitlistLeave(tableId, userId) {
  return waitlistLeaveQueue(waitlist.tableQueue(tableId), userId);
}

/** Offer a freed seat to the head of the table queue (then its group queue). */
function offerSeat(tableId, seat, now = Date.now()) {
  const table = LIVE_TABLES.get(tableId)?.table;
  if (!table || table.tournament || table.seats[seat]?.player) return null;
  const res = waitlist.offer(waitState, tableId, seat, now, { groupKey: waitlist.groupKey(table.cfg), holdMs: WAITLIST_HOLD_MS });
  if (res.status !== 'offered') return null;
  setWaitlist(res.state);
  announceOffer(res.offer);
  return res.offer;
}

/** A seat at `table` just emptied: offer every free, unheld seat to the queue. */
function notifyWaitlist(tableId) {
  const table = LIVE_TABLES.get(tableId)?.table;
  if (!table) return;
  // A seat reserved through Take Seat is not offered while the reservation lasts.
  for (const seat of table.offerableSeats()) offerSeat(tableId, seat);
}

/** Accept the caller's held seat at `tableId`, if any: { seat } or null. */
function heldSeatFor(tableId, userId, now = Date.now()) {
  const res = waitlist.accept(waitState, userId, tableId, now);
  return res.status === 'accepted' ? { seat: res.seat, state: res.state } : null;
}

function sweepWaitlists(now = Date.now()) {
  if (waitlistUnsaved) {
    try {
      saveWaitlist(db, waitState);
      waitlistUnsaved = false;
    } catch (err) { console.error('waitlist save retry', err); }
  }
  const res = waitlist.expire(waitState, now);
  if (!res.expired.length) return;
  setWaitlist(res.state);
  for (const old of res.expired) announceExpired(old);
  for (const made of res.offers) announceOffer(made);
}
setInterval(sweepWaitlists, WAITLIST_SWEEP_MS).unref();

const rotationEnabled=process.env.DANGG_PLAY_ROTATION==='1';
// Not a salted hash, so checkPassword always refuses it: nobody signs in as a bot.
const BOT_PASSWORD='bot-no-login';
const configuredRotationFormats=Object.prototype.hasOwnProperty.call(process.env,'DANGG_PLAY_ROTATION_FORMATS')
  ? process.env.DANGG_PLAY_ROTATION_FORMATS : undefined;
function hasLegacyFlipEntries(id){return !!db.prepare("SELECT 1 FROM tourney_regs WHERE tournament_id=? AND entry_id NOT LIKE 'flip:%'").get(id);}
const rotation=createPlayRotation(db,{releasedFormats:configuredRotationFormats,
  createBot:k=>{const bot=rotationBotProfile(k);return Number(db.prepare('INSERT INTO users(login,nick,password,balance,play_chips,country) VALUES(?,?,?,0,0,?)').run('rotation_'+randomUUID(),bot.nick,BOT_PASSWORD,bot.country).lastInsertRowid);},
  registerBot:(id,t)=>{
    if(!isFlipGo(t)||hasLegacyFlipEntries(t.id))return registerTournamentEntry(id,t,randomUUID(),true);
    const counts=db.prepare("SELECT flight,COUNT(DISTINCT user_id) n FROM flip_play_entries WHERE tournament_id=? AND status='paid' GROUP BY flight").all(t.id);
    const count=f=>counts.find(r=>r.flight===f)?.n||0;
    // Scheduled rotation slots spread bots across the real flight windows (public 2a938f3).
    const flight=/^play-rotation-[0-9]+$/.test(t.id)?scheduledFlipFlight(counts):[1,2,3,4,5,6,7,8].filter(f=>count(f)<9).sort((a,b)=>(a<=2?0:1)-(b<=2?0:1)||count(a)-count(b))[0];
    return registerFlipPlayStacks(db,t.id,id,flight,1,true);
  }
});
renameLegacyRotationBots(db);
let rotationPublishedAt=-1;
let rotationSnapshot = null;
function checkRotation() {
  try { rotationSnapshot = rotationHealth(db); }
  catch (error) {
    rotationSnapshot = null;
    console.error('Tournament health unavailable', error.message);
  }
}
const retryIdleFlights = tournamentRecovery();
setInterval(() => {
  if (shuttingDown || startupMaintenance() || !startupTournamentRoomsRestored) return;
  checkRotation();
  if (!rotationSnapshot) return;
  const attempts = retryIdleFlights(rotationSnapshot.alerts, id => ROOM_OWNER.get(id));
  for (const attempt of attempts) console.info('Tournament idle deal retry', attempt);
}, 30000).unref();
const flipEvents=createFlipEvents(db);
const goPrizeTables=createGoPrizeTables(db);
const handleWaitlistRoute = createWaitlistRoutes({
  json, requireUser, limiter: waitlistLimiter, db, liveTables: LIVE_TABLES,
  getState: () => waitState, commit: commitWaitlist,
  leaveQueue: (queueKey, userId) => waitlistLeaveQueue(queueKey, userId, { answered: true }),
});

/**
 * Admin: empty a queue and release the seats it holds. Waiting players get a
 * `waitlist_update` (position 0) from setWaitlist; seat holders get `waitlist_expired`.
 * A released seat is offered on as usual (e.g. to the group queue of that table).
 */
function clearWaitlistQueue(queueKey, admin) {
  const res = adminWaitlist.clearQueue(waitState, queueKey);
  // The clear and its audit row are one write: if either fails, nothing changed and the admin can retry.
  commitWaitlist(res.state, () => db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(
    admin.login, 'waitlist_clear', `${queueKey} · ${res.removed.length} waiting · ${res.released.length} held released`));
  for (const old of res.released) {
    announceExpired(old, 'cleared');
    offerSeat(old.tableId, old.seat);
  }
  return res;
}

const handleAdminWaitlistRoute = adminWaitlist.createAdminWaitlistRoutes({
  json, requireAdmin, readBody,
  isActive: (queueKey) => adminWaitlist.activeQueueKeys(waitState).includes(queueKey),
  clear: clearWaitlistQueue,
  summarize: () => adminWaitlist.summarizeQueues(waitState, {
    joinedAt: waitSince, now: Date.now(),
    nickOf: (id) => db.prepare('SELECT nick FROM users WHERE id = ?').get(id)?.nick || `#${id}`,
    tableNameOf: (id) => LIVE_TABLES.get(id)?.table.cfg.name || db.prepare('SELECT name FROM tables WHERE id = ?').get(id)?.name || id,
  }),
});

const tableNameOf = (id) => LIVE_TABLES.get(id)?.table.cfg.name || db.prepare('SELECT name FROM tables WHERE id = ?').get(id)?.name || id;

const handleAdminChatRoute = createAdminChatRoutes({
  db, json, requireAdmin, tableNameOf,
  onDeleted: ({ channel }) => { if (channel.startsWith('table:')) chatStore.forget(channel.slice('table:'.length)); },
});

protectAuditLog(db);
const adminJournal = createJournal({ db, file: path.join(DATA_DIR, JOURNAL_NAME) });
adminJournal.start({ restored: RESTORE_RESULT.applied });
const JOURNAL_EVERY_MS = 1000;
setInterval(() => adminJournal.seal(), JOURNAL_EVERY_MS).unref();
process.once('exit', () => adminJournal.seal()); // What the shutdown itself recorded.
const issueLimits = createIssueLimits({ db, dailyChips: dailyLimitFrom(process.env), allowance: (...who) => approvals.allowance(...who) });
const approvals = createApprovals({ db, json, readBody, requireAdmin, getSetting, setSetting, limits: issueLimits.summary() });
const recentLogins = createRecentLogins();
const adminTokenOf = (req) => tokenFrom(req, { allowCookie: false });
const isConfirmed = (req) => recentLogins.isConfirmed(adminTokenOf(req));
const isColleague = (id) => { const user = db.prepare('SELECT is_admin, staff_role FROM users WHERE id = ?').get(id); return Boolean(user?.is_admin || user?.staff_role); };
const readLog = createReadLog(db);
ensureHandIndex(db);
const handleAdminAuditRoute = createAdminAuditRoute({ db, json, requireAdmin, onExport: (actor) => readLog.exported(actor, 'audit log'), forConsole: (rows) => withUndo(db, rows) });
const handleAdminHandsRoute = createAdminHandsRoute({ db, json, requireAdmin });
const handleAdminSettingsRoute = createAdminSettingsRoute({
  db, json, requireAdmin, readBody, getSetting, setSetting, jackpotSeed: JACKPOT_SEED, issue: issueLimits, isConfirmed,
  defaults: () => {
    const cashDrop = readCashDropConfig(getSetting);
    const deposits = depositLimits(getSetting);
    // Only expose the configured organizer's sandbox switch on the operator listener.
    const owner = process.env.GAMINGO_CATALOG_ORGANIZER_ID;
    const hasDemo = process.env.GAMINGO_FUN_JURISDICTION && /^[1-9][0-9]*$/.test(owner || '');
    return {
      [SHOWCASE_SETTING]: SHOWCASE_ENV_DEFAULT,
      deposit_max: deposits.max,
      deposit_daily_max: deposits.dailyMax,
      [RETENTION_SETTING]: DEFAULT_RETENTION,
      [CASHDROP_SETTING_KEYS.rate]: cashDrop.rate,
      [CASHDROP_SETTING_KEYS.amountBb]: cashDrop.amountBb,
      ...(hasDemo ? { [`gamingo_platform_demo_${owner}`]: process.env.GAMINGO_PLATFORM_DEMO_OWNER === owner } : {}),
    };
  },
  onSaved: (keys) => {
    if (!keys.some((key) => ['rake_percent', 'rake_cap', 'bot_speed_ms'].includes(key))) return;
    for (const id of LIVE_TABLES.keys()) invalidateCash(id);
  },
});
const handleAdminTransactionsRoute = createAdminTransactionsRoute({ db, json, requireAdmin, onExport: (actor) => readLog.exported(actor, 'transactions') });
const handleAdminUsersListRoute = createAdminUsersListRoute({ db, json, requireAdmin, publicUser });
const paidEntryEnabled = paidClubEntrySwitch();
// This opt-in never enables mandatory fees, subscription passes or other Clubs.
const verifiedClubOwner = process.env.GGPOKER_VERIFIED_CLUB_OWNER_ID;
const permitsVerifiedEntry = ownerId => paidEntryEnabled ||
  (String(ownerId) === verifiedClubOwner && Number.isSafeInteger(ownerId) && ownerId > 0);
// A product whose service is switched off here is neither listed nor added.
const diamondsEnabled = process.env.GGPOKER_ORGANIZER_CHIPS === 'enforce' && diamondSwitch();
const hiddenProducts = [...(paidEntryEnabled ? [] : ['club-entry']), ...(diamondsEnabled ? [] : [DIAMOND_PLUGIN_ID])];
const handleMarketplaceRoute = createMarketplaceRoutes({ db, json, requireUser, requireAdmin, readBody, creatorOffers: id => marketplaceAutomation.creatorOffers(id),
  creatorPurchases: id => marketplaceAutomation.creatorPurchases(id), hiddenProducts });
const handleGitHubStarRoute = createGitHubStarRoutes({ json, readBody, clientKey: abuseClientKey });
const organizerChipMode = process.env.GGPOKER_ORGANIZER_CHIPS || 'off';
if (!['off', 'enforce'].includes(organizerChipMode)) throw new Error('GGPOKER_ORGANIZER_CHIPS must be off or enforce');
const chipEconomyEnabled = organizerChipMode === 'enforce';
const playerSales = playerChipSales();
if (chipEconomyEnabled && process.env.GGPOKER_USAGE_BILLING !== 'enforce') throw new Error('Organizer chips require service billing enforce mode');
for (const tableName of ['tables', 'tournaments']) {
  if (!db.prepare(`PRAGMA table_info(${tableName})`).all().some((column) => column.name === 'play_money')) db.exec(`ALTER TABLE ${tableName} ADD COLUMN play_money INTEGER NOT NULL DEFAULT 0`);
  if (!db.prepare(`PRAGMA table_info(${tableName})`).all().some((column) => column.name === 'chip_economy')) db.exec(`ALTER TABLE ${tableName} ADD COLUMN chip_economy INTEGER NOT NULL DEFAULT 0`);
}
// GG-curve bounty events settle each knockout and the champion's own head directly, as the Play
// Money catalog does. They never also fund the durable bounty ledger: that paid Mystery and Ocean
// KO draws, and a PKO champion's head, a second time when the ledger was closed at completion.
// The regular Hold'em PKO preset is paid from the format wallet but settles its knockouts through this ledger.
const bountyMode = t => !!t && (!usesFormatPlayWallet(t) || t.ruleset === 'play_holdem_pko') && !isShortDeckBounty(t) && t.payout_curve !== 'gg' && genericBountyMode(t);
const bounties = bountyLedger(db);
bounties.initializeRuns(bountyMode);

/**
 * A deal paid on cancellation, once per run. Builds before award_run used the event alone: if this run's
 * cancel was begun by one, its reference is kept, so finishing that cancel pays nobody again.
 */
function dealCancelReference(t, userId) {
  const plain = `deal-cancel:${t.id}:${userId}`;
  const begun = !t.award_run && db.prepare('SELECT 1 FROM transactions WHERE user_id=? AND reference=? AND julianday(created_at)>=julianday(?)').get(userId, plain, t.start_at);
  return begun ? plain : `${plain}:${awardRunStamp(t)}`;
}

function payFundedBounty(t, userId, amount, source) {
  if (t.chip_economy) {
    // A club event runs once, so its journal reference needs no run stamp. The journal refuses the
    // stamp's '@' and '#', which used to stop every club bounty event at its first knockout.
    organizerChips.moveInTransaction({ organizerId: t.owner_id, from: `event:${t.id}-bounty`,
      to: `wallet:${userId}`, amount, kind: 'bounty_award', reference: `event:${t.id}:bounty:${source}:${userId}` });
  } else {
    const reference = `bounty:${t.id}@${awardRunStamp(t)}:${source}:${userId}`;
    recordTournamentPrize(userId, t.id, t.mode === 'MYSTERY' ? 'mystery_bounty' : 'bounty',
      amount, `Bounty: ${t.name}`, reference);
  }
}

const organizerChips = createOrganizerChips({ db });
const organizerClubs = createOrganizerClubs({ db, paidEntry: paidEntryEnabled, permitsVerifiedEntry });
const clubEventResults = createClubEventResults(db);
// Paid Club entry needs a profile the owner saved: the offer and the checkout ask the same question.
const clubProfileSaved = (ownerId) => !!db.prepare('SELECT 1 FROM organizer_club_profiles WHERE owner_id=?').get(ownerId);
// Never put private Club affiliations in a public player profile.
const accountRecovery = createAccountRecovery({ db, isGuest: (user) => /^guest_[0-9a-f]{8}-[0-9a-f]{3}$/.test(user.login) });
/** Every password check and change takes its turn here (password-work.js). */
const passwordTurn = createPasswordTurns();
const accountEmail = createAccountEmail({ db, isAvailable: (user) => accountRecovery.status(user).available });
const accountEmailRoutes = createAccountEmailRoutes({
  db, accountEmail, mailer: createMailer(), json, readBody, maxBodyBytes: AUTH_BODY_MAX_BYTES, requireUser, passwordTurn, confirmPassword,
  clientKeyOf: abuseClientKey, networkFailures: loginIpLimiter, minPasswordLength: accountRecovery.minPasswordLength, openRecoveredSession,
});
const confirmAdminLogin = createConfirmLogin({
  db, json, requireAdmin, tokenOf: adminTokenOf, checkPassword: checkPasswordAsync, takeTurn: passwordTurn,
  clientKeyOf: abuseClientKey, limiter: loginAccountLimiter, recent: recentLogins,
});
const handleUndoRoute = createUndoRoute({
  db, json, requireAdmin, addTransaction, settings: handleAdminSettingsRoute.store, issue: issueLimits, isConfirmed,
});
ensureAuditTargets(db);
ensureWalletIndex(db);
const handleAdminTimelineRoute = createAdminTimelineRoute({ db, json, requireAdmin, readLog });
const handleAdminVersionsRoute = createAdminVersionsRoute({ db, json, requireAdmin, settings: handleAdminSettingsRoute.store, casino: () => readCasinoConfig(getSetting) });
const handleAdminFindRoute = createAdminFindRoute({ db, json, requireAdmin, settingKeys: () => Object.keys(handleAdminSettingsRoute.store.read()) });
const tournamentRunId = db.prepare('SELECT run_id FROM tournaments WHERE id = ?');
const campaigns = createCampaigns({
  db, notify: notifyUser, tournamentRun: (id) => `${id}:${tournamentRunId.get(id)?.run_id ?? ''}`,
  pay: (userId, amount, memo, kind, reference) => addTransactionEx(userId, 'campaign', amount, memo, kind, { reference }),
});
const dailyClose = createDailyClose({ db, json, readBody, requireAdmin });
setInterval(() => { dailyClose.closeWhenDue().catch((error) => console.error('daily close failed, will retry', error)); }, CLOSE_CHECK_MS).unref();
ensureFairPlay(db);
const sanctions = createSanctions({
  db, json, readBody, requireAdmin, mayUseCase: (actor, caseId) => fairPlay.mayUse(actor, caseId),
  lock: (userId) => { revokeSessions('user_id = ?', userId); removeFromLiveTables(userId, 'Account locked'); },
  send: (actor, userId, text) => {
    const { lastInsertRowid } = db.prepare('INSERT INTO direct_messages (from_id, to_id, body) VALUES (?,?,?)').run(actor.id, userId, text);
    notifyUser(userId, { type: 'dm', from_id: actor.id, nick: actor.nick, messageId: Number(lastInsertRowid) });
  },
});
const STAFF_SWEEP_MS = 60_000;
const handleStaffAccessRoute = createStaffAccessRoute({ json, requireAdmin });
setInterval(() => { try { endStaffAccess(); } catch (error) { console.error('staff access sweep failed, will retry', error); } }, STAFF_SWEEP_MS).unref();
const fairPlay = createFairPlay({ db, json, readBody, requireAdmin, sanctions });
const scanFairPlay = () => { fairPlay.scan().catch((error) => console.error('fair play scan failed, will retry', error)); };
setTimeout(scanFairPlay, FIRST_SCAN_MS).unref();
setInterval(scanFairPlay, SCAN_EVERY_MS).unref();
const CAMPAIGN_SWEEP_MS = 15_000;
const BROADCAST_SWEEP_MS = 5_000;
setInterval(() => { try { sanctions.sweep(); } catch (error) { console.error('ban sweep failed, will retry', error); } }, CAMPAIGN_SWEEP_MS).unref();
setInterval(() => { try { campaigns.sweep(); } catch (error) { console.error('campaign sweep failed, will retry', error); } }, CAMPAIGN_SWEEP_MS).unref();
const broadcasts = createBroadcasts({ db, json, readBody, requireAdmin, campaigns, notify: notifyUser });
setInterval(() => { try { broadcasts.sweep(); } catch (error) { console.error('message sweep failed, will retry', error); } }, BROADCAST_SWEEP_MS).unref();
const handleAnalyticsRoute = createAnalyticsRoute({ db, json, requireAdmin });
const handleCampaignRoute = createCampaignRoutes({
  db, json, readBody, requireAdmin, requireUser, campaigns, issue: issueLimits, isConfirmed, viewerOf: (req) => { const user = userByToken(tokenFrom(req)); return user && !publicUser(user).is_guest ? user : null; }, // A guest sees what a visitor sees.
});
/** Saves an event and counts what its guarantee adds; `{ refusal }` when that passes a limit. */
const promiseEvent = (req, actor, before, after, save) => issueLimits.promise(
  { actor, amounts: eventPromise(before, after), source: 'guarantee', confirmed: isConfirmed(req) }, save);
/** The change and its audit row are saved together, or not at all. */
function inAdminTransaction(work) {
  db.exec('BEGIN IMMEDIATE');
  try { const result = work(); db.exec('COMMIT'); return result; } catch (error) { db.exec('ROLLBACK'); throw error; }
}
/** Set a hashed password. Returns whether that cancelled a recovery code, so the player can be told to make a new one. */
function setPassword(userId, hashed) {
  const hadCode = accountRecovery.status({ id: userId }).active;
  db.prepare('UPDATE users SET password = ? WHERE id = ?').run(hashed, userId);
  return hadCode;
}
/** After a reset: the new password, every other device signed out, and this one signed in. */
function openRecoveredSession(req, res, user, hashed, action) {
  const recoveryCancelled = setPassword(user.id, hashed);
  revokeSessions('user_id = ?', user.id);
  db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(user.login, action, '');
  const token = newSession(user.id, req.headers['user-agent'] || '', closeSessionConnections);
  setAuthSessionCookie(req, res, token);
  return json(res, 200, { token, user: signedInUser(user), recoveryCancelled });
}
/** Check the signed-in player's own password, within a password turn. Answers the request and returns false when it is wrong or tried too often. */
async function confirmPassword(res, user, password) {
  if (passwordCheckLimiter.isBlocked(user.id)) { json(res, 429, { error: 'Too many wrong passwords. Try again in 15 minutes.' }); return false; }
  if (typeof password === 'string' && await checkPasswordAsync(password, user.password)) return true;
  passwordCheckLimiter.record(user.id);
  json(res, 400, { error: 'Current password is incorrect' });
  return false;
}
/** Count one request of a player's allowance. Answers it and returns false when the allowance is used up. */
function withinLimit(res, limiter, userId, error) {
  if (limiter.isBlocked(userId)) { json(res, 429, { error }); return false; }
  limiter.record(userId);
  return true;
}
// Use live seats only. An observer, waitlist entry or previous buy-in is not a seat.
function activeTableForLogin(userId) {
  let best, priority = -1;
  for (const { table } of LIVE_TABLES.values()) {
    const player = table.seatOf(userId)?.player;
    if (!player || player.isBot || player.leaveAfterHand) continue;
    const pending = table.handInProgress() && player.inHand && !player.folded;
    const rank = pending ? (table.actor === userId ? 3 : 2) : player.sittingOut ? 0 : 1;
    if (rank > priority) {
      best = table.cfg.id;
      priority = rank;
    }
  }
  return best;
}

function signedInUser(user) {
  const account = publicUser(user);
  try { return { ...account, clubs: organizerClubs.signInClubs(user.id) }; }
  catch (error) {
    console.warn('Club navigation unavailable at sign-in', error.code);
    return { ...account, clubs: [] };
  }
}
const tenantSubdomains = createTenantSubdomains({ db, liveTableRake: (id) => { const table = LIVE_TABLES.get(id)?.table; return table ? { rakePercent: table.rakePercent, rakeCap: table.rakeCap } : null; }, playerSales, paidEntry: paidEntryEnabled });
initSundayCrown(db);
let nextCrownCheck = 0;
const handleAdminProvisioningRoute = createAdminProvisioningRoute({ db, json, requireAdmin, readBody, tenantSubdomains });
const diamonds = createDiamonds({ db, chips: organizerChips, clubs: organizerClubs, enabled: diamondsEnabled,
  assertMovementAllowed: ({ organizerId, userId }) => organizerChips.assertSessionCreditUnlocked(organizerId, userId, organizerId) });
const handleDiamondRoute = createDiamondRoutes({ diamonds, json, requireUser, readBody });
const clubMerchant = process.env.NERVIXPAY_CLUB_MERCHANT_ID;
const nervixPayConnections = createNervixPayConnections({ db });
// Approved connections last seven days; this swaps their keys well before that.
const NERVIXPAY_RENEWAL_CHECK_MS = 5 * 60 * 1000;
const renewNervixPayConnections = () => nervixPayConnections.renewDue().catch(() => console.error('NervixPay connection renewal failed'));
setTimeout(renewNervixPayConnections, 5000).unref();
setInterval(renewNervixPayConnections, NERVIXPAY_RENEWAL_CHECK_MS).unref();
const clubProvider = createClubEntryProvider({ merchantId: clubMerchant, resolveConnections: () => clubEntryConnections({
  db, connections: nervixPayConnections, merchantId: clubMerchant,
  publisherId: process.env.DANGG_CLUB_ENTRY_PUBLISHER_ID, token: process.env.NERVIXPAY_CLUB_TOKEN,
}) });
const clubVerificationLimiter = createRateLimiter({limit:20,windowMs:60000});
let entryLedger;
function clubLedger() {
  const creator = db.prepare("SELECT owner_user_id FROM marketplace_publishers WHERE id=? AND status='approved'").get(process.env.DANGG_CLUB_ENTRY_PUBLISHER_ID || '');
  if (!creator || !clubMerchant) throw Object.assign(new Error('Paid club entry is not configured.'),{status:503});
  return entryLedger ||= createClubEntryLedger({db,clubs:organizerClubs,grantHouse:organizerBilling.grantHouse,grantCredit:organizerBilling.redeemCredit,grantBonus:organizerBilling.grantEntryFeeCredit,publisherUserId:creator.owner_user_id,merchantId:clubMerchant});
}
async function reconcileClubEntries() {
  if (!process.env.DANGG_CLUB_ENTRY_PUBLISHER_ID || !clubProvider.configured()) return 0;
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='club_entry_orders'").get()) return 0;
  return reconcileClubPayments({ db, ledger: clubLedger(), provider: clubProvider });
}
// A hosted payment page can close before the user returns. Only settle receipts
// the merchant API has already matched to an open order on this installation.
if (clubMerchant && process.env.DANGG_CLUB_ENTRY_PUBLISHER_ID) {
  let checking = false;
  setInterval(async () => {
    if (checking) return;
    checking = true;
    try { await reconcileClubEntries(); }
    catch { console.warn('Club payment check unavailable'); }
    finally { checking = false; }
  }, 30000).unref();
}
function clubBlocksTable(row,userId) {
  return row?.private && !row.play_money && db.prepare('SELECT 1 FROM organizer_club_profiles WHERE owner_id=?').get(row.owner_id) && !organizerClubs.canEnter(row.owner_id,userId);
}

const organizerBilling = createOrganizerBilling({ db,
  ownerWaiverId: /^[1-9]\d*$/.test(process.env.OWNER_SERVICE_WAIVER_USER_ID ?? '') ? Number(process.env.OWNER_SERVICE_WAIVER_USER_ID) : null, mode: process.env.GGPOKER_USAGE_BILLING || 'off',
  onOrganizerMembership: (grant) => {
    const owner = db.prepare('SELECT nick FROM users WHERE id=?').get(grant.organizerId);
    const at = new Date().toISOString();
    db.prepare('INSERT OR IGNORE INTO organizer_club_profiles(owner_id,name,description,entry_fee_cents,created_at,updated_at) VALUES(?,?,\'\',0,?,?)')
      .run(grant.organizerId, owner?.nick || `Organizer ${grant.organizerId}`, at, at);
    tenantSubdomains.ensureClubSlug(grant.organizerId, owner?.nick || '');
    // The paid membership's Cash Chips are not part of the free week.
    if (chipEconomyEnabled && !grant.freeWeek) organizerChips.grantMembership(grant);
  } });
const usageBilling = organizerBilling.mode === 'enforce';
const marketplaceCommerce = createMarketplaceCommerce({ db, membershipActive: usageBilling ? organizerBilling.membershipActive : undefined });
function renewOrganizerMemberships() {
  try { organizerBilling.renewDue(); }
  catch (error) { console.error('Organizer renewal scan failed', error); }
}
if (usageBilling) {
  renewOrganizerMemberships();
  setInterval(renewOrganizerMemberships, 30000).unref();
}
organizerChips.releaseDueGrants();
const organizerChipEvents = createOrganizerChipEvents({ db, clubAccess: clubAccessSql, chips: organizerChips, onCancelled: ({ organizerId, tournamentId }) => organizerBilling.refundTournamentSetup({ userId: organizerId, tournamentId }) });
const organizerChipSpin = createOrganizerChipSpin({ db, chips: organizerChips });
const organizerSpinTickets = createOrganizerSpinTickets({ db, chips: organizerChips });
organizerChipSpin.recoverRounds();
organizerChips.recoverSessions();
const usesOrganizerChips = (table) => !!table.cfg.chip_economy;
const chipWalletBalance = (table, userId) => organizerChips.balance(table.cfg.owner_id, userId);
// Existing product-wide purchases need an explicit migration before changing their promise.
if (usageBilling && db.prepare("SELECT 1 FROM marketplace_paid_access WHERE product_id IN ('cash-games-manager','tournaments-manager','spin-and-go-manager') AND status='active' AND (expires_at IS NULL OR expires_at>?) LIMIT 1").get(new Date().toISOString())) {
  throw new Error('Reconcile existing paid product access before enabling service-credit billing.');
}
const legacyManagementPolicy = createManagementPolicy({ db, commerce: marketplaceCommerce });
const managementPolicy = usageBilling ? {
  ...legacyManagementPolicy, mode: 'enforce',
  check: (actor, productId) => managementPolicy.account(actor.id).access.find((entry) => entry.product_id === productId) || { can_manage: false },
  error: () => ({ error: 'An active organizer membership is required.', code: 'membership_required', marketplace_url: '/marketplace' }),
  catalog: () => ({ ...legacyManagementPolicy.catalog(), mode: 'enforce', billing_model: 'service_credits' }),
  account: (id) => {
    const account = legacyManagementPolicy.account(id);
    const member = organizerBilling.account(id).memberships.organizer;
    return { ...account, mode: 'enforce', billing_model: 'service_credits', access: account.access.map((entry) => ({
      ...entry, active: member.active && entry.reason !== 'not_implemented', can_manage: member.active && entry.reason !== 'not_implemented',
      expires_at: member.expires_at, reason: entry.reason === 'not_implemented' ? entry.reason : member.active ? 'organizer_membership' : 'membership_required',
    })) };
  },
} : legacyManagementPolicy;
// Included tools default to listed. Hiding a listing never changes hosting rights.
const managementListingKey = (owner, id) => `club_management_listing_${owner}_${id}`;
function addManagementListings(plugins, owner, { publicSite = false, ownerView = false } = {}) {
  const account = managementPolicy.account(owner);
  for (const plugin of account.plugins) {
    if (!plugin.implemented || !account.access.some(a => a.product_id === plugin.id && a.active)) continue;
    const visible = getSetting(managementListingKey(owner, plugin.id), true) !== false;
    if (publicSite && !visible) {
      plugins.delete(plugin.id);
      continue;
    }
    const item = plugins.get(plugin.id) ?? { id: plugin.id, name: plugin.name, summary: plugin.summary, category: 'Club management' };
    if (ownerView && usageBilling) item.visible = visible;
    plugins.set(plugin.id, item);
  }
}
const handleManagementRoute = createManagementRoutes({
  db, commerce: marketplaceCommerce, policy: managementPolicy, billing: organizerBilling, json, requireUser, requireAdmin, readBody,
  autoCheckoutEnabled: () => readNervixPayRuntimeConfig(getSetting).marketplace_auto_checkout,
});
const gamingo = createGamingo({ db, billing: organizerBilling, commerce: marketplaceCommerce,
  connections: process.env.GGPOKER_GAMINGO_CONNECTIONS || '{}' });
const handleGamingoRoute = createGamingoRoutes({ gamingo, requireUser, readBody, json,
  catalogOwner: process.env.GAMINGO_CATALOG_ORGANIZER_ID,
  platformDemoOwner: process.env.GAMINGO_PLATFORM_DEMO_OWNER, funJurisdiction: process.env.GAMINGO_FUN_JURISDICTION, getSetting, setSetting,
  funProvider: () => createGamingoFunProvider({ operatorId: process.env.GAMINGO_OPERATOR_ID, keyId: process.env.GAMINGO_KEY_ID, secret: process.env.GAMINGO_KEY_SECRET, aggregatorId: process.env.GAMINGO_AGGREGATOR_ID }),
  catalogProvider: () => createGamingoSandboxProvider({ operatorId: process.env.GAMINGO_OPERATOR_ID,
    keyId: process.env.GAMINGO_KEY_ID, secret: process.env.GAMINGO_KEY_SECRET, aggregatorId: process.env.GAMINGO_AGGREGATOR_ID }),
});
const contributorSubmissions = createContributorSubmissions({ db, commerce: marketplaceCommerce, billing: organizerBilling });
const handleContributorRoute = createContributorRoutes({ submissions: contributorSubmissions, json, requireUser, requireAdmin, readBody });
const handleOrganizerBillingRoute = createOrganizerBillingRoutes({ eventResults: clubEventResults, db, billing: organizerBilling, tenantSubdomains, json, requireUser, requireAdmin, readBody, liveTables: LIVE_TABLES, getSetting, broadcastState });
const handleSqueeze3dRoute = createSqueeze3dRoutes({ db, billing: organizerBilling, liveTables: LIVE_TABLES, json, requireUser, readBody });
const handleNervixPayConnectionRoute = createNervixPayConnectionRoutes({ connections: nervixPayConnections, requireUser, readBody, json, isGuestUser: user => /^guest_[0-9a-f]{8}-[0-9a-f]{3}$/.test(user.login) });
const marketplaceAutomation = createMarketplaceAutomation({
  db,
  commerce: marketplaceCommerce,
  billing: organizerBilling,
  resolvePublisherConnection: (uid) => nervixPayConnections.status(uid).hasRecord ? nervixPayConnections.connectionFor(uid) : null,
  autoCheckoutEnabled: () => readNervixPayRuntimeConfig(getSetting).marketplace_auto_checkout,
  receiptMerchant: () => readNervixPayRuntimeConfig(getSetting).nervixpay_receipt_merchant,
});
setInterval(() => {
  marketplaceAutomation.reconcileCreatorPayments().catch(() => console.error('Creator payment verification failed'));
}, 30000).unref();
const worldBridge = createWorldBridge({ db });
const clubSubscriptions = createClubSubscriptions({ db, playerSales, clubs: organizerClubs });
const organizerFunding = createOrganizerFunding({ db, chips: organizerChips, playerSales });
/**
 * How a paid Club entry price is collected: { link } the operator set for it, { automatic: true } when
 * the approved NervixPay connection makes the link at checkout, or null when paid entry is closed.
 */
async function paidClubEntry(cents, organizerId) {
  // A setting that cannot be read, or a link that is not a payment id, closes paid entry;
  // it must not take the Club's public page down with it or offer a checkout that cannot open.
  let links;
  try { links = JSON.parse(process.env.DANGG_VERIFIED_CLUB_LINKS || '{}') || {}; } catch { return null; }
  if (Object.hasOwn(links, cents)) return await clubProvider.linkSupports(links[cents], Number(cents)) ? { link: links[cents] } : null;
  return await clubProvider.canLinkFee(db, cents, organizerId) ? { automatic: true } : null;
}
const organizerFundingProviders = createOrganizerFundingProviders({ connections: process.env.ORGANIZER_NERVIXPAY_CONNECTIONS || '{}',
  resolveConnection: (id, legacy) => nervixPayConnections.status(Number(id)).hasRecord ? nervixPayConnections.connectionFor(Number(id)) : legacy });
const organizerSessionCredit = createOrganizerSessionCredit({ db, chips: organizerChips, funding: organizerFunding });
// A player can close the payment page before coming back; deliver what they paid for anyway.
if (chipEconomyEnabled) {
  let checking = false;
  setInterval(async () => {
    if (checking) return;
    checking = true;
    try { await pickUpOrganizerPayments({ db, funding: organizerFunding, sessionCredit: organizerSessionCredit, providers: organizerFundingProviders }); }
    catch (error) { console.error('Organizer payment check failed', error); }
    finally { checking = false; }
  }, 30000).unref();
}
const handleOrganizerSessionCreditRoute = createOrganizerSessionCreditRoutes({ db, sessionCredit: organizerSessionCredit, providers: organizerFundingProviders, mode: organizerChipMode, playerSales,
  requireUser, readBody, json, limiter: createRateLimiter({ limit: 20, windowMs: 60000 }) });
const handleOrganizerFundingRoute = createOrganizerFundingRoutes({ db, funding: organizerFunding, providers: organizerFundingProviders, mode: organizerChipMode, playerSales,
  requireUser, readBody, json, limiter: createRateLimiter({ limit: 20, windowMs: 60000 }) });
const handleOrganizerChipRoute = createOrganizerChipRoutes({ db, chips: organizerChips, events: organizerChipEvents,
  spin: organizerChipSpin, spinTickets: organizerSpinTickets, billing: organizerBilling, json, requireUser, requireAdmin, readBody, mode: organizerChipMode, playerSales,
  onEventResolved: (id) => {
    for (const flight of TOURNAMENT_ROOMS.get(id)?.flights || []) {
      const entry = LIVE_TABLES.get(flight.id);
      if (!entry) continue;
      for (const client of entry.clients) {
        if (client.readyState === 1) client.send(JSON.stringify({ type: 'error', error: 'This tournament has been settled. Return to the tournament lobby.' }));
        client.tables.delete(flight.id);
        client.statePatches?.delete(flight.id);
      }
    }
    disposeTournamentRoom(id, { force: true });
  },
  prepareSpin: (id, cancel = false) => {
    const table = LIVE_TABLES.get(id)?.table;
    if (table?.financialError || table?.spinStarted() && !table.spinWinner) throw Object.assign(new Error('This round is already running or needs reconciliation.'), { status: 409 });
    if (cancel && table?.humans().length) throw Object.assign(new Error('Players must leave before cancelling the reserve.'), { status: 409 });
    table?.resetSpinIfIdle();
  } });
function playMoneySetup({ create }) {
  db.exec('BEGIN IMMEDIATE');
  try { const result = create(); db.exec('COMMIT'); return result; }
  catch (error) { db.exec('ROLLBACK'); throw error; }
}
const requireManagement = (actor, productId, action, res) => {
  if (usageBilling) {
    if (action.startsWith('admin_') && actor.is_admin) return true;
    organizerBilling.requireMembership(actor.id, 'organizer'); return true;
  }
  return managementPolicy.requireAccess(actor, productId, action, res, json);
};
setInterval(() => { if (usageBilling) { try { organizerChips.releaseDueGrants(); organizerBilling.tickCash(); } catch (error) { console.error('organizer billing renewal failed', error); } } }, 1000).unref();
function serviceCanDeal(table, markStarted = false) {
  if(table.tournament?.flipGoFinal){
    const room=TOURNAMENT_ROOMS.get(table.cfg.tournamentId);
    if(room && holdForGoBreak(room, table, Date.now(), markStarted)) return false;
    if(room?.finalTable && room.goDeal?.interested.size){
      const players=room.alivePlayers();
      const existing=room.goDeal.offer;
      if(room.goDeal.beforeHand(players,room.payouts().slice(0,players.length).map(p=>p.amount),Date.now())){
        if(!existing){
          const offer=room.goDeal.offer;
          setTimeout(()=>{if(room.goDeal.offer===offer || !room.goDeal.offer)table.maybeStart();},Math.max(0,offer.expiresAt-Date.now())+1).unref();
        }
        return false;
      }
    }
  }
  // GG-curve events take every room barrier (synchronized break, ICM deal vote, FFT seat pick,
  // hand-for-hand). Legacy managed events keep their own break clock and are not paused here.
  if ((table.tournament?.payoutCurve==='gg'||table.progressiveBounty||table.tournament?.mysteryBattle||table.tournament?.flipGoFinal) && TOURNAMENT_ROOMS.get(table.cfg.tournamentId)?.canStartHand(table) === false) return false;
  if (table.financialError || (usesOrganizerChips(table) && !chipEconomyEnabled)) return false;
  if (usesOrganizerChips(table) && table.tournament && db.prepare('SELECT status FROM tournaments WHERE id=?').get(table.cfg.tournamentId)?.status !== 'running') return false;
  if (!table.cfg.private || !table.cfg.owner_id || table.tournament) return true;
  if (table.cfg.game !== 'spingold') {
    if ((table.cfg.play_money && !usesOrganizerChips(table)) || !usageBilling) return true;
    if (organizerBilling.canDeal(table.cfg.id)) return true;
    if (process.env.GGPOKER_AUTO_CASH_FIRST_DEAL !== 'off' && !organizerBilling.cashSession(table.cfg.owner_id, table.cfg.id)) {
      if (!markStarted) return organizerBilling.canStartCashOnFirstDeal({ userId: table.cfg.owner_id, tableId: table.cfg.id });
      return organizerBilling.startCashOnFirstDeal({ userId: table.cfg.owner_id, tableId: table.cfg.id }).ok;
    }
    return false;
  }
  const schedule = db.prepare('SELECT * FROM organizer_spin_schedule WHERE table_id=?').get(table.cfg.id);
  if (!schedule) return true; // Legacy Spin tables retain their existing lifecycle.
  if (Date.parse(schedule.start_at) > Date.now()) return false;
  if (markStarted && !schedule.started_at) db.prepare('UPDATE organizer_spin_schedule SET started_at=? WHERE table_id=?').run(new Date().toISOString(), table.cfg.id);
  return true;
}
const RELEASE_HEALTH = createReleaseHealth({ db, commit: appVersionInfo().commit ?? null });
setInterval(() => RELEASE_HEALTH.save(), 60_000).unref();
process.once('exit', () => RELEASE_HEALTH.save());
// Releases and backups: the game only leaves requests for the helper on its host.
const HOST_REQUESTS = createHostRequests({ db, dataDir: DATA_DIR, releases: RELEASE_HEALTH.list, restored: RESTORE_RESULT.applied });
const handleHostRoutes = createHostRoutes({ json, requireAdmin, readBody, host: HOST_REQUESTS });
// Snapshots go to the OS temp dir (override with GGPOKER_BACKUP_TMP); never inside DATA_DIR.
const handleAdminBackupRoute = createAdminBackupRoute({
  db, json, requireAdmin, dataDir: DATA_DIR, tempRoot: process.env.GGPOKER_BACKUP_TMP || undefined,
});

// Restore uploads are validated in the temp dir and staged as DATA_DIR/restore-pending.db;
// db.js applies them on the next start. The live DB is never swapped while running.
const handleAdminRestoreRoute = createAdminRestoreRoute({
  isPromised: HOST_REQUESTS.isRestorePromised, db, json, requireAdmin, dataDir: DATA_DIR, tempRoot: process.env.GGPOKER_BACKUP_TMP || undefined,
});
// Bounded server-side snapshots under DATA_DIR/backups; restore from one goes through the same queue.
const handleAdminSnapshotRoutes = createAdminSnapshotRoutes({
  isPromised: HOST_REQUESTS.isRestorePromised, db, json, requireAdmin, readBody, dataDir: DATA_DIR, tempRoot: process.env.GGPOKER_BACKUP_TMP || undefined, getSetting,
});
const handleAdminTableDuplicateRoute = createAdminTableDuplicateRoute({ db, json, requireAdmin, readBody,
  authorizeCopy: (actor, source, res) => {
    if ((usageBilling && source.private) || source.chip_economy) { json(res, 409, { error: 'Create a new billed private table through its organizer account.' }); return false; }
    return requireManagement(actor, tableManagementProduct(source.game), 'admin_table_duplicate', res);
  } });

// Cash Drop ledger: one `cashdrop` row per hand, keyed by hand id (idempotent on retry).
const CASHDROP_LEDGER = createCashDropLedger(db, addTransactionEx);

// Cross-room leaderboard (leaderboard.js): VIP points, Elo or XP.
const LEADERBOARD = createLeaderboard(db);

// Rush pools (rush-pool.js): fold-and-move queue per pool (game + sb + bb) and the Cash Drop.
// Rush pool lobby (rush-lobby.js): real hands/hr per pool table and today's Rush leaderboard.
const RUSH_LOBBY = createRushLobby(db);
const RECENT_WINNERS = createRecentWinners(db);
const TABLE_STATS = createTableStats(db);
const DAILY_LEADERBOARD = createDailyLeaderboard(db, {
  pay: (userId, amount, memo, reference) => {
    const entry = addTransactionEx(userId, 'daily_leaderboard', amount, memo, 'USD', { reference, onDuplicate: 'skip' });
    // A replayed settlement pays nobody twice and must not announce twice either.
    if (entry?.applied) notifyUser(userId, prizeEvent(amount, memo));
    return entry;
  },
});
const PLAYER_LABELS = createPlayerLabels(db);
// The seated player behind a nick: the given live table first, then any live table.
function findSeatedByNick(nick, tableId = null) {
  const entries = tableId && LIVE_TABLES.has(tableId) ? [LIVE_TABLES.get(tableId), ...LIVE_TABLES.values()] : LIVE_TABLES.values();
  for (const entry of entries) {
    const seat = entry.table.occupiedSeats().find((s) => s.player.nick === nick);
    if (seat) return seat.player;
  }
  return null;
}
const PLAYER_NOTES = createPlayerNotes(db, { findSeated: findSeatedByNick });

const PROP_BETS = createPropBets({
  db,
  ledger: (userId, kind, amount, memo, reference) => addTransactionEx(userId, kind, amount, memo, 'USD', { reference, onDuplicate: 'skip' }),
});
PROP_BETS.ensureSchema();
const PROP_BET_SWEEP_MS = 15_000;
setInterval(() => PROP_BETS.sweep(), PROP_BET_SWEEP_MS).unref();
// Bot-only hand histories older than a day are pruned in small batches (they filled the disk).
const handRetention = createHandRetention(db);
setInterval(() => {
  try { handRetention.prune(Date.now()); } catch (error) { console.error('bot hand prune failed', error); }
}, BOT_HAND_PRUNE_EVERY_MS).unref();
// Hands saved before the player index existed are added a little at a time.
const HAND_INDEX_EVERY_MS = 1000;
const handIndexTimer = setInterval(() => {
  try { if (!backfillHandIndex(db)) clearInterval(handIndexTimer); } catch (error) { console.error('hand index step failed', error); }
}, HAND_INDEX_EVERY_MS);
handIndexTimer.unref();
// The same for audit rows written before their index existed; later rows are read when someone looks.
const auditIndexTimer = setInterval(() => {
  try { if (!indexAuditTargets(db)) clearInterval(auditIndexTimer); } catch (error) { console.error('audit index step failed', error); }
}, HAND_INDEX_EVERY_MS);
auditIndexTimer.unref();
// HUD subject: an explicit id, else the player seated at this table under that nick, else
// the account currently holding it; a nick with no account (an old bot) stays a nick.
function hudIdentity(tableId, { id, nick }) {
  if (id) return { id, nick };
  const seat = LIVE_TABLES.get(tableId)?.table.occupiedSeats().find((s) => s.player.nick === nick);
  if (seat) return { id: seat.player.id, nick };
  const account = /^u:(\d+)$/.exec(PLAYER_NOTES.resolveKey({ target: nick }) || '');
  return account ? { id: Number(account[1]), nick } : nick;
}

/** `/api/lobby` `rushPools`: one row per Rush pool, with the pool's group wait-list queue. */
function lobbyRushPools(tables) {
  return buildRushPools(tables, {
    handsByTable: RUSH_LOBBY.handsPerHourByTable(),
    groupWait: (key) => waitlist.queueSize(waitState, waitlist.groupQueue(key)),
  });
}

const RUSH_POOL = createRushPool({
  listPoolTableIds: ({ game, sb, bb }) =>
    db.prepare('SELECT id FROM tables WHERE game = ? AND sb = ? AND bb = ? AND enabled = 1').all(game, sb, bb).map((r) => r.id),
  getLiveTable: (id) => getLiveTable(id),
  getEntry: (id) => LIVE_TABLES.get(id),
  findUser: (id) => db.prepare('SELECT * FROM users WHERE id = ?').get(id),
  cashOutSeat: (table, userId, reason, opts) => cashOutSeat(table, userId, reason, opts),
  seatHuman: (table, user, buyin, seat) => seatHuman(table, user, buyin, seat),
  broadcastState: (table) => broadcastState(table),
  isRealUser: (id) => !!db.prepare('SELECT 1 FROM users WHERE id = ?').get(id),
  getSetting: (key, fallback) => getSetting(key, fallback),
  ledger: CASHDROP_LEDGER,
});

const CUSTOM_CFG = new Map(); // tournament tables not stored in the cash-game table list

// C4 dealer log (OpenPlayers extra). Only tables someone is watching get lines, so
// unattended bot tables do not grow chat_messages on every hand.
function postDealerLine(tableId, text, key) {
  if (!LIVE_TABLES.get(tableId)?.clients?.size) return;
  try { chatService.addSystemLine(tableId, text, { key }); } catch (e) { console.error('dealer line', e); }
}

/** A club's page lists its Cash Chip events, so its members may open them. Entry still takes a ticket. */
function clubMemberMayView(id, userId) {
  const t = db.prepare(`SELECT t.owner_id FROM tournaments t JOIN organizer_club_profiles c ON c.owner_id=t.owner_id
    WHERE t.id=? AND t.private=1 AND t.enabled=1 AND t.chip_economy=1 AND COALESCE(t.play_money,0)=0`).get(id);
  return !!t && organizerClubs.canEnter(t.owner_id, userId);
}

// A settled private final releases its claims. Only the current run's recorded
// finalists retain access through the result, even if a tournament id is reused.
function phaseAccessSql(alias) {
  return `(${alias}.phase_type='final' AND ${alias}.phase_group<>'' AND CASE WHEN ${alias}.status='completed'
    THEN EXISTS (SELECT 1 FROM tournament_final_standings f, json_each(f.result,'$.players') player
      WHERE f.tournament_id=${alias}.id AND f.run_id=${alias}.run_id AND json_extract(player.value,'$.id')=?)
    ELSE EXISTS (SELECT 1 FROM tournament_phase_qualifiers q WHERE q.phase_group=${alias}.phase_group AND q.user_id=?) END)`;
}

function canViewTournament(id, userId) {
  const uid = userId ?? null;
  if (uid !== null && clubMemberMayView(id, uid)) return true;
  return !!db.prepare(`SELECT 1 FROM tournaments t WHERE t.id=? AND
    (COALESCE(t.private,0)=0 OR t.owner_id=?
      OR EXISTS (SELECT 1 FROM tourney_regs r WHERE r.tournament_id=t.id AND r.user_id=?)
      OR EXISTS (SELECT 1 FROM tourney_award_entries a WHERE a.tournament_id=t.id AND a.user_id=? AND a.entry_id IS NOT NULL)
      OR EXISTS (SELECT 1 FROM organizer_chip_tickets k WHERE k.tournament_id=t.id AND k.holder_id=? AND k.state IN ('redeemed','consumed'))
      OR (t.chip_economy=1 AND ${clubAccessSql('t.owner_id', '?')})
      OR ${phaseAccessSql('t')})`)
    .get(id, uid, uid, uid, uid, uid, uid, new Date().toISOString(), uid, uid);
}

function tableRow(id) {
  return db.prepare('SELECT * FROM tables WHERE id = ?').get(id);
}

// Do not recycle a table under a player, observer or reserved seat.
function idleCash(entry) {
  const { table } = entry;
  return !entry.clients.size && !table.handInProgress() && !table.humans().length
    && !table.reservations.size && !table.holds.size && !waitingFor(waitState, table.cfg);
}

function invalidateCash(id) {
  const entry = LIVE_TABLES.get(id);
  if (!entry || !publicCash(entry.table.cfg)) return;
  if (idleCash(entry)) clearTable(id);
  else entry.refreshWhenIdle = true;
}

function getLiveTable(id) {
  if (LIVE_TABLES.has(id)) return LIVE_TABLES.get(id).table;
  const row = CUSTOM_CFG.get(id) || tableRow(id);
  // No live Battle Royale table is ever built: its rules are unverified (B0).
  if (!row || isBattleRoyale(row.game)) return null;
  const cfg = {
    ...row,
    requireHuman: publicCash(row),
    botSpeed: getSetting('bot_speed_ms', 900),
    seats: row.seats,
    ...cashRakeConfig(row, getSetting),
    ...(row.game === 'spingold' && row.chip_economy ? { rakePercent: row.rake_percent ?? 5 } : {}),
  };
  const table = new PokerTable(cfg, {
    botLearning: BOT_LEARNING,
    onAddonBreak: (table) => scheduleTournamentRoomSave(TOURNAMENT_ROOMS.get(table.cfg.tournamentId)),
    canStartHand: (table) => {
      const t = table.tournament;
      if (usesLegacyAddonBreak(t)) {
        const room = TOURNAMENT_ROOMS.get(table.cfg.tournamentId);
        if (!t.addonBreakUntil && !breakState(t, Date.now()).nextBreakAt) {
          // All flights finish their current hand before the shared 60-second offer.
          if (!room || room.anyHandInProgress()) { table.nextHandAt = Date.now() + 250; return false; }
          t.addonBreakUntil = Date.now() + 60000;
          scheduleTournamentRoomSave(room);
        }
        if (addonBreak(t)) {
          table.nextHandAt = t.addonBreakUntil;
          table.emit({type:'addon_offer', until:table.nextHandAt, chips:t.addon_chips, price:t.addon_fee});
          return false;
        }
      }
      return serviceCanDeal(table, true);
    },
    saveRebuyWindow: table => {
      const room = TOURNAMENT_ROOMS.get(table.cfg.tournamentId);
      return !room || saveTournamentRoom(room, { voidLiveHands: true, forReload: true }).ok;
    },
    mayRebuy: (table,p) => {
      const t = table.tournament;
      return !!t?.rebuy_max && !TOURNAMENT_ROOMS.get(table.cfg.tournamentId)?.deal && t.level <= t.rebuy_until_level &&
        (t.rebuy_max === -1 || reloadsUsed(table.cfg.tournamentId,p.id,'rebuy') < t.rebuy_max);
    },
    beforeSettlement: (table, summary) => {
      if (!usesOrganizerChips(table) || table.tournament || table.spin) return;
      organizerChips.settleHand({ organizerId: table.cfg.owner_id, tableId: table.cfg.id, handId: table.handId,
        players: table.humans().map((player) => ({ userId: player.id, sessionId: player.sessionId, amount: player.stack + (player.pendingTopUp || 0) })),
        rake: summary.rake || 0 });
    },
    onEvent: (t, evt) => {
      broadcastTable(t, evt);
      // C4 dealer log (OpenPlayers extra): one line per hand start.
      if (evt.type === 'hand_start') {
        postDealerLine(t.cfg.id, dealerStartText(evt.handNo), `start:${t.handId || evt.handNo}`);
      }
      // Every bet, call, check and fold goes to the chat log (the "All" filter), not on the table.
      if (evt.type === 'action') {
        const text = dealerActionText(t.seats[evt.seat]?.player?.nick, evt, t);
        if (text) postDealerLine(t.cfg.id, text);
      }
    },
    onHandSave: (h) => {
      const goFinal = !!table.tournament?.flipGoFinal;
      // Every Flip & Go table (including a Go that skipped the Flip stage) retries a failed
      // history write before clearing busts (public 0199490); bust groups stay Go-final only.
      const battle = isMysteryBattle(table.tournament);
      const retryHistory = battle || goFinal || table.cfg.ruleset === 'play_flip_go';
      let historyStored = false;
      try {
        h = tagMysteryBattleHand(h, table);
        const paidDeal=TOURNAMENT_ROOMS.get(table.cfg.tournamentId)?.goDeal?.completed;
        if(paidDeal)h.meta={...h.meta,goDealId:paidDeal.id};
        if (retryHistory) db.exec('SAVEPOINT go_hand_history');
        try {
          db.prepare(`INSERT INTO hands (hand_id,tournament_id,hand_no,table_id,table_name,game,players,board,pot,result,hero_cards,actions,meta)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
            h.handId || null, table.cfg.tournamentId || null, h.handNo, h.tableId, h.tableName, h.game, JSON.stringify(h.players),
            h.board.join(' '), h.pot, JSON.stringify(h.result), h.heroCards || '', JSON.stringify(h.actions || []),
            JSON.stringify(h.meta || {})
          );
          if (goFinal) attachGoBustGroups(db,table.cfg.tournamentId,h.handId,h.players);
          // A crash must not restore pre-hand stacks after the result is durable.
          // Other flights still in play resume from their opening stacks.
          if (battle) {
            const room = TOURNAMENT_ROOMS.get(table.cfg.tournamentId);
            const saved = ROOM_OWNER.save(room, { voidLiveHands: true });
            if (!saved.ok) throw new Error('Battle checkpoint failed: ' + saved.reason);
          }
          if (retryHistory) db.exec('RELEASE go_hand_history');
          historyStored = true;
        } catch (error) {
          if (retryHistory && db.isTransaction) db.exec('ROLLBACK TO go_hand_history; RELEASE go_hand_history');
          throw error;
        }
        TABLE_STATS.invalidate(h.tableId);
        const target = Number(table.tournament?.targetStack || 0);
        if (target > 0 && table.tournament?.mode === 'SATELLITE') {
          const participants=h.players.slice().sort((a,b)=>
            (a.seat-table.button-1+table.seats.length)%table.seats.length-(b.seat-table.button-1+table.seats.length)%table.seats.length);
          const settled=settleTargetStack(participants,target);
          if(settled.awards.length){
            for(const id of settled.awards) if(!table.seatOf(id)?.player?.isBot||rotation.isBot(id))
              awardSatelliteTicket(id,table.cfg.tournamentId,'Target-stack qualification: '+table.cfg.name);
            const qualification={target,awards:settled.awards,transfers:settled.transfers,unassigned:settled.unassigned,removed:settled.removed};
            db.prepare('UPDATE hands SET meta=? WHERE tournament_id=? AND hand_id=?').run(JSON.stringify({...h.meta,qualification}),table.cfg.tournamentId,h.handId);
            for(const p of settled.players){const seat=table.seatOf(p.id);if(seat)seat.player.stack=p.stack;}
            table.emit({type:'target_stack_qualified',...qualification});
          }
        }
        productEvents.record('hand_completed', {
          isBot: isBotOnlyHand(h.players),
          properties: { table_id: h.tableId, pot: h.pot, rake: h.result?.rake || 0 },
        });
        const winners = h.result?.winners || [];
        // One write for the whole table's ratings. The hand's rewards are saved right after and confirm it on disk.
        writeWithoutWaiting(db, () => writeTogether(db, () => {
          for (const p of (h.players || [])) {
            if (!p || !p.id || p.inHand === false) continue;
            const u = db.prepare('SELECT id, elo FROM users WHERE id = ? AND deleted_at IS NULL').get(p.id);
            if (!u) continue;
            const won = winners.some((w) => Number(w.id) === Number(p.id));
            const game = eloGame(h.game);
            const rating = db.prepare('SELECT elo FROM elo_ratings WHERE user_id = ? AND game = ?').get(u.id, game);
            const before = Number(rating?.elo ?? u.elo ?? 1000);
            let oppSum = 0, oppCount = 0;
            for (const other of (h.players || [])) {
              if (!other || other.id === p.id || other.inHand === false) continue;
              const ou = db.prepare('SELECT elo FROM users WHERE id = ? AND deleted_at IS NULL').get(other.id);
              if (!ou) continue;
              const orating = db.prepare('SELECT elo FROM elo_ratings WHERE user_id = ? AND game = ?').get(other.id, game);
              oppSum += Number(orating?.elo ?? ou.elo ?? 1000); oppCount++;
            }
            const oppAvg = oppCount ? oppSum / oppCount : 1000;
            const expected = 1 / (1 + Math.pow(10, (oppAvg - before) / 400));
            const delta = Math.max(-30, Math.min(30, Math.round(24 * ((won ? 1 : 0) - expected))));
            const next = Math.max(0, before + delta);
            const overall = Math.max(0, Number(u.elo ?? 1000) + delta);
            db.prepare('INSERT INTO elo_ratings (user_id,game,elo) VALUES (?,?,?) ON CONFLICT(user_id,game) DO UPDATE SET elo = excluded.elo').run(u.id, game, next);
            db.prepare('UPDATE users SET elo = ? WHERE id = ?').run(overall, u.id);
            db.prepare('INSERT INTO elo_history (user_id,hand_id,delta,before,after,game) VALUES (?,?,?,?,?,?)').run(u.id, h.handId || null, next - before, before, next, game);
          }
        }));
        // Mystery Battle Rush is an in-event fast-fold flight, never the cash Rush pool.
        if (!isMysteryBattle(table.tournament)) RUSH_POOL.settleHand(h, table);
      } catch (e) {
        console.error('hand save', e);
        // Flip & Go completion depends on this hand for field-wide places. The table keeps the
        // original summary and retries it before clearing busts. Battle also retries a failed checkpoint. Other formats retain legacy
        // best-effort history behavior.
        if (retryHistory && !historyStored) return false;
      }
      // Run it 2-3 times: one line per board, each when the table reaches that board's result.
      const boardTexts = dealerBoardTexts(h.result, table);
      if (boardTexts.length) {
        const at = runResultAt(boardTexts.length, h.result.shared ?? 0);
        boardTexts.forEach((text, b) => setTimeout(
          () => postDealerLine(h.tableId, text, `result:${h.handId || h.handNo}:${b + 1}`), at[b] ?? 0,
        ));
      } else {
        const resultText = dealerResultText(h.result, table);
        if (resultText) postDealerLine(h.tableId, resultText, `result:${h.handId || h.handNo}`);
      }
    },
    onTournamentPayout: (table, p) => {
      if (usesOrganizerChips(table)) {
        if (p.payout > 0) return organizerChipEvents.award({ organizerId: table.cfg.owner_id, tournamentId: table.cfg.tournamentId, userId: p.id, amount: p.payout, payoutId: `place:${p.place}` });
        return;
      }
      try {
        const u = db.prepare('SELECT * FROM users WHERE id = ?').get(p.id);
        if (u && p.ticket) awardSatelliteTicket(u.id, table.cfg.tournamentId, `Satellite ticket: ${table.tournament.ticket || table.cfg.name}`);
        else if (u) recordTournamentPrize(u.id, table.cfg.tournamentId, 'tourney_payout', p.payout, `${table.cfg.name} — finished ${ordinal(p.place)}`);
        if (p.payout > 0) {
          // Paid in the unit the entry was charged in, as the winner's message says (playChips).
          const event = db.prepare('SELECT * FROM tournaments WHERE id=?').get(table.cfg.tournamentId);
          const playChips = !!event && (isShortDeckBounty(event) || usesFormatPlayWallet(event));
          table.emit({ type: 'tourney_payout', ...p, playChips, ...ggFinishBounty(table, p.id) });
        }
      } catch (e) { console.error('tourney payout', e); }
    },
    spinOutcome: (table) => usesOrganizerChips(table) ? organizerChipSpin.outcomeForTable(table.cfg.id) : undefined,
    onSpinInsurance: (table, outcome) => settleSpinInsurance(table, outcome),
    beforeSpinDraw: (table, outcome) => {
      if (!usesOrganizerChips(table)) return;
      const round = organizerChipSpin.currentRound(table.cfg.id);
      if (!round) throw new Error('Organizer must open Spin entries first.');
      organizerChipSpin.commitRound({ roundId: round.id, outcome,
        players: table.humans().map((p) => ({ userId: p.id, sessionId: p.sessionId, amount: table.cfg.min_buyin })) });
    },
    onSpinPayout: (table, p) => {
      if (usesOrganizerChips(table)) return organizerChipSpin.payPlace({ tableId: table.cfg.id, userId: p.id, sessionId: p.sessionId, place: p.place, amount: p.payout });
      try {
        const res = settleSpinPayout(table, p);
        if (res.reason === 'no session') console.error('spin payout without session', table.cfg.id, p.id);
      } catch (e) { console.error('spin payout', e); }
    },
    onTournamentBust: (table, p) => {
      try {
        if (table.tournament?.targetStack) {
          consumeTournamentEntry(table,p.id);
          const source = db.prepare('SELECT * FROM tournaments WHERE id=?').get(table.cfg.tournamentId);
          const result = source && satelliteResult(source, p.id);
          if (result) for (const client of LIVE_TABLES.get(table.cfg.id).clients) sendTournamentFinish(client, source, table.cfg.id, result);
          return; // Target tickets were already settled with the saved hand.
        }
        if (!table.progressiveBounty) consumeTournamentEntry(table, p.id);
        if (table.cfg.tournamentId && !table.tournament?.managed) PROP_BETS.recordBust(table.cfg.tournamentId, p.id, p.place);
        // Multi-table events rank the whole field, not the seat's own table.
        if (table.tournament?.managed) {
          TOURNAMENT_ROOMS.get(table.cfg.tournamentId)?.onBust(table.cfg.id, p);

          if (table.progressiveBounty) consumeTournamentEntry(table, p.id);
        }
      } catch (e) { if (table.progressiveBounty || table.tournament?.flipGoFinal || table.cfg.ruleset === 'play_flip_go') { table.nextHandAt = Date.now() + 1000; throw e; }
        if (usesOrganizerChips(table)) { table.financialError = 'Tournament payout reconciliation required'; pauseChipEvent(db, table.cfg.tournamentId, LIVE_TABLES); throw e; } console.error('tourney bust', e); }
    },
    onFlightSettled: (table, winner) => {
      try {
        TOURNAMENT_ROOMS.get(table.cfg.tournamentId)?.onFlightSettled(table.cfg.id, winner);
      } catch (e) { if (usesOrganizerChips(table)) { table.financialError = 'Tournament reconciliation required'; pauseChipEvent(db, table.cfg.tournamentId, LIVE_TABLES); throw e; } console.error('tourney flight settled', e); }
    },
    onTournamentEnd: (table, winner) => {
      if (usesOrganizerChips(table)) throw new Error('Organizer events require the managed tournament room.');
      try {
        const tid = table.cfg.tournamentId;
        if (tid) {
          db.prepare("UPDATE tournaments SET status = 'completed' WHERE id = ?").run(tid);
          db.prepare('DELETE FROM tourney_regs WHERE tournament_id = ?').run(tid);
        }
        const u = db.prepare('SELECT * FROM users WHERE id = ?').get(winner.id);
        if (u && table.tournament?.mode === 'SATELLITE' && !table.tournament?.targetStack) {
          awardSatelliteTicket(u.id, tid, `Satellite ticket: ${table.tournament.ticket || table.cfg.name}`);
        } else if (u && winner.prize > 0) {
          recordTournamentPrize(u.id, tid, 'tourney_win', winner.prize, `Tournament win: ${table.cfg.name}`);
        }
        db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run('system', 'tournament_end', `${table.cfg.name} winner ${winner.nick} ${winner.prize || 0}`);
      } catch (e) { console.error('tournament end', e); }
    },
    onMint: (table, kind, amount) => {
      if (usesOrganizerChips(table)) return;
      const key = kind === 'bot' ? 'mint_bot_total' : 'mint_spin_total';
      setSetting(key, (Number(getSetting(key, 0)) || 0) + Number(amount || 0));
    },
    // The total an Ocean KO was drawn at when it was first paid, or null: saved with that payment.
    drawnBountyTotal: (table, { bustedId }) => {
      if (!table.cfg.tournamentId) return null;
      const event = db.prepare('SELECT * FROM tournaments WHERE id=?').get(table.cfg.tournamentId) || null;
      return runReceiptAmount(db, { tournamentId: table.cfg.tournamentId, run: event ? awardRunStamp(event) : undefined, kind: 'ocean:' + pkoReference(table.cfg.tournamentId, bustedId, null, event) });
    },
    onUnattributedBounty: (table, { bustedId, head }) => {
      // A knockout whose pots were lost in a restart. Its cash half may already be in the
      // ledger; whatever of the busted player's head is not goes to the eventual champion.
      const room = TOURNAMENT_ROOMS.get(table.cfg.tournamentId);
      if (!room || !(head > 0)) return;
      const event = db.prepare('SELECT * FROM tournaments WHERE id=?').get(table.cfg.tournamentId) || null;
      // A PKO knockout is paid under its entry's reference; a fixed knockout under its bust's hand.
      const reference = table.progressiveBounty
        ? pkoReference(table.cfg.tournamentId, bustedId, null, event)
        : fixedKnockoutReference({ tournamentId: table.cfg.tournamentId, tableId: table.cfg.id, handNo: table.handNo, bustedId, runKey: ggRunKey(event) });
      const paid = db.prepare("SELECT COALESCE(SUM(amount),0) n FROM transactions WHERE tournament_id=? AND kind='bounty' AND reference=?")
        .get(table.cfg.tournamentId, reference).n;
      // An Ocean KO is worth the bounty times its drawn multiplier; the total was saved with the
      // cash payment, and what is still owed is worked out from it, not from the bounty.
      const drawnTotal = runReceiptAmount(db, { tournamentId: table.cfg.tournamentId, run: event ? awardRunStamp(event) : undefined, kind: 'ocean:' + reference });
      room.tournament.unclaimedBounty = (Number(room.tournament.unclaimedBounty) || 0) + outstandingBounty({ head, paid, drawnTotal });
      scheduleTournamentRoomSave(room);
    },
    onBounty: (table, info) => {
      if(table.tournament?.mysteryBattle){
        if(table.tournament.mysteryBattleStage==='final'){
          const event=table.cfg.tournamentId;
          payBattleEnvelope(event,table.handId,info.bustedId,info.shares,MYSTERY_BATTLE_ENVELOPES,randomInt);
          const receipts=db.prepare("SELECT user_id,amount FROM transactions WHERE tournament_id=? AND reference=? AND currency='PLAY' AND kind='mystery_bounty'").all(event,'mbr:'+event+':'+info.bustedId);
          Object.assign(info,settledBattleBounty(info,receipts));
        }else info.shares=[];
        return;
      }
      // Mystery Battle opens envelopes only after its nine-seat final table.
      if (isMysteryBattle(table.tournament) && !mysteryBattleBountyActive(table)) return;
      if (usesOrganizerChips(table)) return organizerChipEvents.awardBounty({ organizerId: table.cfg.owner_id,
        tournamentId: table.cfg.tournamentId, bustedUserId: info.bustedId, amount: info.amount,
        shares: info.shares.map(share => ({ userId: share.winnerId, amount: share.amount })) });
      const creditShares = () => {
        for (const share of info.shares) {
          if (!share.amount) continue;
          const winner = db.prepare('SELECT * FROM users WHERE id = ?').get(share.winnerId);
          if (winner) {
            // A knockout is paid in the unit the entry was charged in: whole Play Money for the
            // format wallet and Short Deck, balance cents for any other event.
            const bountyEvent = db.prepare('SELECT * FROM tournaments WHERE id=?').get(table.cfg.tournamentId) || null;
            const bountyCurrency = !bountyEvent || usesFormatPlayWallet(bountyEvent) || isShortDeckBounty(bountyEvent) ? 'PLAY' : 'USD';
            const applied = info.progressive
              ? addTransactionEx(winner.id,'bounty',share.amount,table.cfg.name,bountyCurrency,{tournamentId:table.cfg.tournamentId,
                reference:pkoReference(table.cfg.tournamentId, info.bustedId, info.entryNumber, bountyEvent),onDuplicate:'skip'}).applied
              : recordTournamentPrize(winner.id, table.cfg.tournamentId || null,
              info.mystery ? 'mystery_bounty' : 'bounty', share.amount,
              `${info.mystery ? 'Mystery bounty' : 'Bounty'}: ${info.bustedNick}`,
              fixedKnockoutReference({ tournamentId: table.cfg.tournamentId || table.cfg.id, tableId: table.cfg.id, handNo: table.handNo, bustedId: info.bustedId, runKey: ggRunKey(bountyEvent) }));
            if (!applied) continue;
          }
          db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run('system', 'bounty',
            `${table.cfg.name} ${share.winnerNick} ${share.amount} (${info.bustedNick})`);
        }
      };
      // An Ocean KO's drawn total is saved in the same step as its cash payment, so a restart
      // that loses the table's pots can still tell what the knockout was worth.
      if (info.oceanKo && table.cfg.tournamentId) {
        const oceanEvent = db.prepare('SELECT * FROM tournaments WHERE id=?').get(table.cfg.tournamentId) || null;
        return oneStep(db, () => {
          recordRunReceipt(db, { tournamentId: table.cfg.tournamentId, run: oceanEvent ? awardRunStamp(oceanEvent) : undefined,
            kind: 'ocean:' + pkoReference(table.cfg.tournamentId, info.bustedId, info.entryNumber, oceanEvent), amount: info.amount });
          creditShares();
        });
      }
      // A funded Mystery envelope has just left the pool. Its payout and the room saved without
      // it are one step; saved apart, a stop in between restored the envelope and paid it again.
      const mysteryRoom = info.mysterySummary ? TOURNAMENT_ROOMS.get(table.cfg.tournamentId) : null;
      if (!mysteryRoom) return creditShares();
      commitMysteryDraw(db, {
        credit: creditShares,
        save: () => { const saved = ROOM_OWNER.save(mysteryRoom, { voidLiveHands: true }); return saved.ok || saved.reason === 'finished'; },
      });
    },
    beforeDeal: (table) => settleChipMoves(table),
    onSeatBusted: (table, player) => {
      if (!table.spin || usesOrganizerChips(table)) return;
      const seat = table.seatOf(player.id);
      const sessionId = seat?.player?.sessionId;
      // Normally a no-op: the place payout (onSpinPayout) already closed this session.
      closeSpinSession(player.id, sessionId, 'Spin bust');
    },
    jackpotPool: () => Number(getSetting('jackpot', JACKPOT_SEED)) || 0,
    onBadBeatJackpot: (table, badBeat) => {
      setSetting('jackpot', Math.max(0, (Number(getSetting('jackpot', JACKPOT_SEED)) || 0) - badBeat.total));
      // A dealt-in player who already left gets the share in their wallet (bots have none).
      for (const share of badBeat.shares) {
        if (!share.departed || share.amount <= 0) continue;
        if (!db.prepare('SELECT 1 FROM users WHERE id = ?').get(share.id)) continue;
        addTransaction(share.id, 'bad_beat_jackpot', share.amount, `Bad Beat Jackpot (${share.role}): ${table.cfg.name}`);
      }
      const who = badBeat.shares.map((s) => `${s.nick}:${s.role}:${s.amount}`).join(' ');
      db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run('system', 'bad_beat_jackpot', `${table.cfg.name} ${badBeat.total} ${who}`);
    },
    onHandComplete: ({ table, winner, summary }) => {
      if (usesOrganizerChips(table)) {
        if (table.cfg.tournamentId) scheduleTournamentRoomSave(TOURNAMENT_ROOMS.get(table.cfg.tournamentId));
        return;
      }
      // Mission progress for humans who were dealt in.
      const saveProgress = () => {
        for (const s of table.seats) {
          if (!s.player || s.player.isBot) continue;
          saveTimeBank(db, table, s.player);
          if (!s.player.inHand) continue;
          bumpMission(s.player.id, 'daily-hands');
          if (winner && winner.id === s.player.id) bumpMission(s.player.id, 'daily-win');
          if (table.board.length >= 3) bumpMission(s.player.id, 'daily-flop');
        }
      };
      // Yesterday's leaderboard prizes are paid, and announced, before this hand's own write opens.
      if (leaderboardStakeFor(table, summary)) DAILY_LEADERBOARD.settle(Date.now());
      writeTogether(db, () => {
        if (table.badBeatEligible()) {
          const add = jackpotAccrual(summary?.rake);
          if (add > 0) setSetting('jackpot', (Number(getSetting('jackpot', JACKPOT_SEED)) || 0) + add);
        }
        rewardHandPlayed(table, summary);
        // Rush progress waits: it counts the players still seated once the pool has moved the rest.
        if (!table.rush) saveProgress();
      });
      if (!table.cfg.private) {
        const playerIds = table.handParticipants().filter((player) => !player.isBot).map((player) => player.id);
        // Who shares a pot won too; a bet that nobody called and came back is no win.
        const winnerIds = [winner?.id, ...(summary?.winners ?? []).filter((won) => won.contested).map((won) => won.id)];
        try { campaigns.onHand({ playerIds, winnerIds, tournamentId: table.cfg.tournamentId }); }
        catch (error) { console.error('campaign progress not saved', error); } // The hand itself is over and paid.
      }
      // Tournament Rush seats move only within their TournamentRoom.
      if (!isMysteryBattle(table.tournament)) moveRushPlayers(table);
      if (table.rush) writeTogether(db, saveProgress);
      if (table.cfg.tournamentId) {
        const room = TOURNAMENT_ROOMS.get(table.cfg.tournamentId);
        if (room) scheduleTournamentRoomSave(room);
      }
    },
  });
  const entry = { table, clients: new Set(), timer: null, lastBroadcast: 0 };
  entry.emptySince = null;
  entry.timer = setInterval(() => {
    try {
      if (startupMaintenance()) return;
      if (publicCash(cfg) && idleCash(entry)) {
        if (entry.refreshWhenIdle) return clearTable(id);
        seedCashBots(table, 0);
        return;
      }
      // A lapsed Take Seat reservation frees its seat for the wait list.
      if (table.expireReservations()) notifyWaitlist(id);
      releaseSeatsToWaitlist(table);
      table.tick();
      if (Date.now() - entry.lastBroadcast > 450) broadcastState(table);
      sweepDisconnected(entry);
      sweepExpiredSitOuts(entry);
      sweepReservedLeaves(entry);
      if (entry.clients.size === 0) {
        if (!entry.emptySince) entry.emptySince = Date.now();
        else if (Date.now() - entry.emptySince > Math.max(45000, DISCONNECT_GRACE_MS)) {
          // A tournament flight outlives its viewers while players are still
          // seated (a moved player reconnects to the new table); an empty one goes.
          if (!table.tournament) {
            if (canCloseIdleTable(table)) closeLiveTable(id, 'Table idle close');
          }
          else if (!table.humans().length && !keepsShowcaseFlight(table)
            && !holdsActiveFlight(TOURNAMENT_ROOMS.get(table.cfg.tournamentId), id)) clearTable(id);
        }
      } else {
        entry.emptySince = null;
      }
    } catch (e) { if (usesOrganizerChips(table)) { table.financialError = 'Chip reconciliation required'; if (table.tournament) pauseChipEvent(db, table.cfg.tournamentId, LIVE_TABLES); } console.error('tick', e); }
  }, 260);
  LIVE_TABLES.set(id, entry);
  // Re-apply any seat holds an earlier instance of this table left on the wait list.
  table.setHolds(holdsFor(id));
  // Players still queued (e.g. restored after a restart) get the free seats before anyone else.
  notifyWaitlist(id);
  if (publicCash(cfg)) seedCashBots(table, waitingFor(waitState, cfg));
  return table;
}

/**
 * Between hands, a bot stands up for each human queued at this table, and any free seat
 * is offered to the queue. Group queues are served by offerSeat's fallback instead, so one
 * group player does not make a bot leave every table of the group.
 */
function releaseSeatsToWaitlist(table) {
  const queued = waitlist.queueSize(waitState, waitlist.tableQueue(table.cfg.id));
  if (!queued) return;
  const released = releaseBotsForWaiting(table, queued);
  if (released || table.offerableSeats().length) notifyWaitlist(table.cfg.id);
}

// Thin delegates: the pool logic lives in rush-pool.js.
function moveRushPlayers(table) { RUSH_POOL.moveQueued(table); }

function flushRushQueue() { RUSH_POOL.flush(); }

function broadcastTable(table, evt) {
  const entry = LIVE_TABLES.get(table.cfg.id);
  if (!entry) return;
  for (const client of entry.clients) {
    if (client.readyState === 1) {
      client.send(JSON.stringify({ type: 'event', event: evt }));
    }
  }
  broadcastState(table);
}

// Seats show the account's country even when seating left it out (tournament moves and restores).
const fillSeatCountries = createSeatCountryFiller((id) => db.prepare('SELECT country FROM users WHERE id = ?').get(id)?.country);

function broadcastState(table) {
  const entry = LIVE_TABLES.get(table.cfg.id);
  if (!entry) return;
  fillSeatCountries(table.seats);
  entry.lastBroadcast = Date.now();
  if (table.tournament?.managed) {
    // Field-wide counters for the table header: "Table 2/3 · 14 left".
    const room = TOURNAMENT_ROOMS.get(table.cfg.tournamentId);
    if (room) {
      const stats = room.stats();
      table.tournament.playersLeft = stats.playersLeft;
      table.tournament.payouts = room.payouts();
      table.tournament.chipLeaders = chipLeaders(room.alivePlayers());
      table.cfg.flightCount = stats.tables;
    }
  }
  const room = table.tournament?.managed && TOURNAMENT_ROOMS.get(table.cfg.tournamentId);
  const chips = usesOrganizerChips(table);
  /** What this viewer sees that the table itself does not know. */
  const extrasFor = (userId) => {
    const extras = {};
    if (room) {
      extras.canDeal = room.canOfferDeal(userId);
      const share = room.deal?.shares.find(s => s.id === userId);
      if (share) extras.icmDeal = { id:room.deal.id, status:room.deal.status, amount:share.amount,
        reserve:room.deal.reserve, accepted:room.deal.accepted.includes(userId), endsAt:room.deal.endsAt };
    }
    if (chips) { extras.organizerBalance = chipWalletBalance(table, userId); extras.spinTicketValue = table.spin ? organizerSpinTickets.available(userId, table.cfg.id)?.price || 0 : 0; }
    return extras;
  };
  let update = null;
  for (const client of entry.clients) {
    if (client.readyState !== 1) continue;
    try {
      if (table.financialError) { client.send(JSON.stringify({ type: 'error', error: 'This table is paused for chip reconciliation.' })); continue; }
      if (client.statePatches) {
        update ||= (entry.patches ||= createTablePatches()).open(table.sharedSnapshot());
        const { own, seats } = table.ownSnapshot(client.userId);
        client.send(update.messageFor(client.statePatches, table.cfg.id, { ...own, ...extrasFor(client.userId), seats }));
      } else client.send(JSON.stringify({ type: 'state', state: Object.assign(table.snapshotFor(client.userId), extrasFor(client.userId)) }));
    } catch { /* noop */ }
  }
}

function seatHuman(table, user, buyin, seatIndex = null, waitForBlinds = false, spinInsurance = false, autoMove = false) {
  if (usesOrganizerChips(table) && !chipEconomyEnabled) return { ok: false, error: 'Organizer Cash Chips are currently disabled.' };
  const existing = table.seatOf(user.id);
  if (existing) return { ok: true, seat: existing.index };
  if (usageBilling && table.cfg.private && table.cfg.owner_id && !serviceCanDeal(table)) return { ok: false, error: 'The organizer must start or fund this table before joining.' };
  if (table.spin) {
    if (usesOrganizerChips(table) && organizerChipSpin.currentRound(table.cfg.id)?.state !== 'waiting') return { ok: false, error: 'The organizer must open entries for a new Spin first.' };
    table.resetSpinIfIdle();
    if (!table.spinStakeValid()) return { ok: false, error: 'This Jackpot SNG stake is not available' };
    if (table.spinStarted()) return { ok: false, error: 'This Jackpot SNG has already started' };
  }
  const entryRaw = toInt(buyin) ?? table.cfg.min_buyin;
  if (entryRaw < table.cfg.min_buyin || entryRaw > table.cfg.max_buyin) return { ok: false, error: 'invalid buy-in' };
  const spinProduct = table.spin && !usesOrganizerChips(table) ? publicSpinProduct(table.cfg) : null;
  const seatStack = spinProduct?.provisionalChips ?? entryRaw;
  const insurancePremium = spinInsurance && table.spin && !usesOrganizerChips(table) ? entryRaw : 0;
  if (spinInsurance && (!table.spin || usesOrganizerChips(table) || table.cfg.seats !== 3 || entryRaw !== table.cfg.max_buyin || (!spinProduct && !isSpinStake(entryRaw)) || entryRaw !== table.cfg.min_buyin)) return { ok: false, error: 'Insurance is available only for configured Spins' };
  if (!(table.spin && usesOrganizerChips(table) && organizerSpinTickets.available(user.id, table.cfg.id)) && (usesOrganizerChips(table) ? chipWalletBalance(table, user.id) : user.balance) < entryRaw + insurancePremium) return { ok: false, error: usesOrganizerChips(table) ? 'Not enough chips for this organizer' : 'not enough balance' };
  const wantedSeat = toInt(seatIndex, { min: 0, max: table.cfg.seats - 1 });
  if (wantedSeat != null && table.isHeldFor(wantedSeat, user.id)) return { ok: false, error: 'seat held' };
  if (!makeRoomForHuman(table, wantedSeat, user.id)) return { ok: false, error: 'table full' };
  const sessionId = `${table.cfg.id}:${randomUUID()}`;
  if (usesOrganizerChips(table)) (table.spin ? organizerSpinTickets : organizerChips).openSeat({ organizerId: table.cfg.owner_id, userId: user.id, tableId: table.cfg.id, sessionId, amount: entryRaw });
  else if (insurancePremium) buyInsuredSpinSeat(user.id,entryRaw,sessionId,table.cfg.name,table.cfg);
  else addTransactionEx(user.id, 'buyin', -entryRaw, `Buy-in ${table.cfg.name}`, 'USD', {
    sessionId, reference: `in:${sessionId}:1`, onDuplicate: 'skip',
  });
  const res = table.sit({
    id: user.id, nick: user.nick, avatar: user.avatar, country: user.country, ...loadTimeBank(table, user),
    waitForBlinds: waitForBlinds === true, insurance: insurancePremium > 0, insurancePremium,
    rushTransfer: autoMove === true,
  }, wantedSeat, seatStack, sessionId);
  if (!res.ok) {
    if (usesOrganizerChips(table)) organizerChips.closeSeat({ organizerId: table.cfg.owner_id, userId: user.id, tableId: table.cfg.id, sessionId });
    else addTransactionEx(user.id, 'refund', entryRaw, 'Buy-in refund', 'USD', {
      sessionId, reference: `refund:${sessionId}`, onDuplicate: 'skip',
    });
    if (insurancePremium) addTransactionEx(user.id, 'insurance_refund', insurancePremium, 'Spin insurance refund', 'USD', {
      sessionId, reference: `insurance-refund:${sessionId}`, onDuplicate: 'skip',
    });
    return res;
  }
  const seat = table.seatOf(user.id);
  if (seat && seat.player) seat.player.sessionId = sessionId;
  return res;
}

// Bots only fill empty chairs: a human always takes priority over one (see bot-seats.js).
// A bot still holding live cards keeps its seat until the hand ends. A seat held for a
// wait-listed player counts as free only for that player.
function makeRoomForHuman(table, wantedSeat, userId) {
  const target = wantedSeat != null ? table.seats[wantedSeat] : null;
  if (target && !target.player) return true;
  if (target?.player?.isBot && !holdsLiveCards(table, target)) { table.stand(target.player.id); return true; }
  if (table.freeSeatFor(userId)) return true;
  return evictBot(table);
}

function evictBot(table) {
  const seat = evictableBotSeat(table);
  if (!seat) return false;
  table.stand(seat.player.id);
  return true;
}

// Tournament flights keep their earlier rule: a seat is always made for a registered entrant,
// taking an idle bot first and otherwise any bot (tournament bots hold no wallet chips).
function evictTournamentBot(table, { disposableOnly = false } = {}) {
  const canEvict = (seat) => seat.player?.isBot && (!disposableOnly || !seat.player.scheduleBot);
  const idle = table.occupiedSeats().find((s) => canEvict(s) && !holdsLiveCards(table, s));
  if (idle) { table.stand(idle.player.id); return true; }
  const bot = table.occupiedSeats().find(canEvict);
  if (!bot) return false;
  table.stand(bot.player.id);
  return true;
}

/** Wallet writer for one seat's chip moves (Add / Remove Chips): idempotent by reference. */
function seatLedger(table, player) {
  if (usesOrganizerChips(table)) return ({ kind, amount, reference }) => organizerChips.seatMove({ organizerId: table.cfg.owner_id, userId: player.id, tableId: table.cfg.id, sessionId: player.sessionId, kind, amount, reference });
  return ({ kind, amount, memo, reference }) => addTransactionEx(player.id, kind, amount, `${memo} ${table.cfg.name}`, 'USD', {
    sessionId: player.sessionId, reference, onDuplicate: 'skip',
  });
}

/** Before each cash deal: trim stacks set to auto-reduce, then land pending top-ups. */
function settleChipMoves(table) {
  if (table.tournament || table.spin) return;
  for (const player of table.humans()) {
    if (!player.sessionId) continue;
    try {
      settleBeforeDeal({
        player, bb: table.bb, minBuyin: table.cfg.min_buyin, maxBuyin: table.cfg.max_buyin, handNo: table.handNo,
        ledger: seatLedger(table, player),
      });
    } catch (e) { if (usesOrganizerChips(table)) throw e; console.error('chip moves before deal', table.cfg.id, player.id, e); }
  }
}

// opts.forfeit: a Rush fast folder leaving mid-hand keeps every chip they bet in the pot.
function cashOutSeat(table, userId, reason, opts = {}) {
  const seat = table.seatOf(userId);
  if (!seat || !seat.player) return;
  if (usesOrganizerChips(table) && table.financialError) return;
  // A paid cash session stays in its last settled checkpoint until this hand finishes.
  if (usesOrganizerChips(table) && !table.tournament && !table.spin && table.handInProgress() && seat.player.inHand) {
    seat.player.leaveAfterHand = true;
    seat.player.sittingOut = true;
    return;
  }
  // A knocked-out player is still seated until the post-hand tick, which pays their bounty from
  // that seat, ranks the bust and clears it. Leaving in between must not take the knockout
  // along, so the seat waits for the tick. A closing table cannot wait.
  if (table.tournament && !opts.tableClosing && table.owesKnockout(userId)) {
    // Leaving gives up the reload, as it always did: the tick must not wait on a rebuy offer.
    table.declineRebuy(userId);
    return;
  }
  const sessionId = seat.player.sessionId;
  const spinProduct = table.spin && !usesOrganizerChips(table) ? publicSpinProduct(table.cfg) : null;
  const spinEntryRaw = spinProduct ? spinEntryAmount(userId, sessionId) : null;
  saveTimeBank(db, table, seat.player);
  // Chips paid for the next deal never reached the table: they go back before the cash-out.
  if (sessionId && !table.tournament && !table.spin) refundPendingTopUp({ player: seat.player, ledger: seatLedger(table, seat.player) });
  if (table.spinStarted()) {
    // Spin chips are not cash: leaving takes the lowest open place (paid by onSpinPayout),
    // and this close is skipped when that payout already closed the session.
    table.leaveSpin(userId);
    if (!usesOrganizerChips(table)) closeSpinSession(userId, sessionId, reason);
    return;
  }
  // A multi-table event ranks the leaver across the field before the seat goes, like a bust.
  if (table.tournament?.managed && rankTournamentLeaver(table, seat.player, { tableClosing: !!opts.tableClosing })?.keepSeat) return;
  if (table.spin && !usesOrganizerChips(table) && seat.player.insurance) {
    refundSpinInsurance(userId, sessionId, seat.player.insurancePremium, `${table.cfg.name} — insurance cancelled`);
  }
  // stand() folds a live hand first, so the returned stack is what the player really keeps.
  const { stack } = table.stand(userId, opts);
  if (table.tournament) {
    // Leaving a tournament forfeits the entry; it cannot be re-used for a fresh stack.
    consumeTournamentEntry(table, userId);
    const room = TOURNAMENT_ROOMS.get(table.cfg.tournamentId);
    if (room) closeAtMoney(room, room.playersRemaining());
    // A managed leaver ranked in the money keeps that place; the final payout records it.
    const ranked = table.tournament.managed && room?.isFinished(userId);
    if (!usesOrganizerChips(table) && table.cfg.tournamentId && !ranked) {
      try { forfeitTournamentEntry(userId, table.cfg.tournamentId, `${table.cfg.name} — forfeited`); }
      catch (e) { console.error('tourney forfeit', e); }
    }
    return;
  }
  const sid = sessionId || `${table.cfg.id}:${randomUUID()}`;
  if (usesOrganizerChips(table)) { organizerChips.closeSeat({ organizerId: table.cfg.owner_id, userId, tableId: table.cfg.id, sessionId: sid }); return; }
  const cashout = spinProduct ? spinEntryRaw : stack;
  addTransactionEx(userId, cashout > 0 ? 'cashout' : 'session_close', cashout, reason, 'USD', {
    sessionId: sid, reference: `out:${sid}`, onDuplicate: 'skip',
  });
}

/** The keyed rebuy reference for a valid client key, else null (never the unkeyed counter form). */
function keyedRebuyReference(sessionId, idempotencyKey) {
  const ref = rebuyReference(sessionId, 0, idempotencyKey);
  return ref.includes(':k:') ? ref : null;
}

/** Add Chips during a hand: pay now, land at the next deal (REA F14). `amount` is added to what is pending. */
function queueTopUp(ws, table, player, rawAmount, idempotencyKey) {
  const amount = toStrictInt(rawAmount, { min: 0 });
  if (amount === null) return ws.send(JSON.stringify({ type: 'error', error: 'Choose whole chips' }));
  const u = db.prepare('SELECT balance FROM users WHERE id = ? AND deleted_at IS NULL AND banned = 0').get(player.id);
  if (!u) return ws.send(JSON.stringify({ type: 'error', error: 'not enough balance' }));
  if (!player.sessionId) player.sessionId = `${table.cfg.id}:${randomUUID()}`;
  const res = setPendingTopUp({
    player, total: (player.pendingTopUp || 0) + amount, minBuyin: table.cfg.min_buyin, maxBuyin: table.cfg.max_buyin,
    balance: usesOrganizerChips(table) ? chipWalletBalance(table, player.id) : u.balance, ledger: seatLedger(table, player),
    // Same keyed reference as a between-hands rebuy: one Add Chips submission is paid once.
    chargeReference: keyedRebuyReference(player.sessionId, idempotencyKey),
  });
  if (res.duplicate) return broadcastState(table);
  if (!res.ok) return ws.send(JSON.stringify({ type: 'error', error: res.error }));
  // A bust that queued chips no longer holds up the deal.
  table.clearRebuyHold(player.id);
  broadcastState(table);
}

/** Record a managed-event leaver's finishing place (and prize) before their entry is forfeited. */
function rankTournamentLeaver(table, player, { tableClosing = false } = {}) {
  try {
    return TOURNAMENT_ROOMS.get(table.cfg.tournamentId)?.onLeave(table.cfg.id, player, { holdSeat: !tableClosing });
  } catch (e) {
    if (!usesOrganizerChips(table)) return console.error('tourney leave place', e);
    table.financialError = 'Tournament payout reconciliation required';
    pauseChipEvent(db, table.cfg.tournamentId, LIVE_TABLES);
    throw e;
  }
}

function consumeTournamentEntry(table, userId) {
  const tid = table.cfg.tournamentId;
  if (!tid) return;
  db.prepare('DELETE FROM tourney_regs WHERE tournament_id = ? AND user_id = ?').run(tid, userId);
}

function hasLiveSocket(entry, userId, except = null) {
  for (const client of entry.clients) {
    if (client !== except && client.userId === userId && client.readyState === 1) return true;
  }
  return false;
}

// Cash out players whose connection has been gone longer than the grace period
// (tournament players are blinded out instead; their seat is never forfeited).
/** Native SitOutTimeExpired: a cash seat that sat out past its countdown is cashed out. */
function sweepExpiredSitOuts(entry) {
  const table = entry.table;
  table.refreshSitOutClocks(Date.now(), waitingForTable(table.cfg, (key) => waitlist.queueSize(waitState, key)));
  for (const id of table.expiredSitOuts()) {
    table.emit({ type: 'sit_out_expired', playerId: id });
    cashOutSeat(table, id, `Sit-out time expired at ${table.cfg.name}`);
    notifyWaitlist(table.cfg.id);
  }
}

/** "Leave table after this hand": cash the seat out once its hand is over. */
function sweepReservedLeaves(entry) {
  const table = entry.table;
  for (const id of pendingLeaves(table)) leaveAfterHandNow(table, id);
}

function exitReceipt(table, id, player) {
  const sessionId = player?.sessionId;
  if (!sessionId || table.tournament || table.spin || usesOrganizerChips(table)) return null;
  const rows = db.prepare('SELECT kind, amount FROM transactions WHERE user_id = ? AND session_id = ?').all(id, sessionId);
  return tableExitSummary(rows, db.prepare('SELECT balance FROM users WHERE id = ?').get(id)?.balance, player.postedBlinds);
}

// opts.forfeit: a Rush fast folder whose folded hand is still running leaves it at once.
function leaveAfterHandNow(table, id, opts = {}) {
  const player = table.seatOf(id)?.player;
  cashOutSeat(table, id, `Left ${table.cfg.name} after the hand`, opts);
  const exitSummary = exitReceipt(table, id, player);
  // Never put a wallet balance in the table's public event stream.
  for (const client of LIVE_TABLES.get(table.cfg.id)?.clients ?? []) {
    if (client.userId === id && client.readyState === 1) {
      client.send(JSON.stringify({ type: 'event', event: { type: 'left_after_hand', playerId: id, exitSummary } }));
    }
  }
  broadcastState(table);
  notifyWaitlist(table.cfg.id);
}

function sweepDisconnected(entry) {
  const table = entry.table;
  const now = Date.now();
  if (entry.waitingDisconnects) {
    for (const [userId, since] of entry.waitingDisconnects) {
      if (hasLiveSocket(entry, userId)) entry.waitingDisconnects.delete(userId);
      else if (now - since >= DISCONNECT_GRACE_MS) {
        entry.waitingDisconnects.delete(userId);
        waitlistLeave(table.cfg.id, userId);
      }
    }
  }
  for (const p of table.humans()) {
    if (!p.disconnectedAt) continue;
    if (hasLiveSocket(entry, p.id)) { p.disconnectedAt = 0; p.disconnected = false; continue; }
    if (now - p.disconnectedAt < DISCONNECT_GRACE_MS) continue;
    const live = table.handInProgress();
    if (table.tournament || table.spinStarted()) {
      // A tournament or running Spin seat is never forfeited by a dropped connection: a live hand
      // runs on the clock and time bank, then the player is blinded out until they come back.
      if (!p.away) Object.assign(p, awayChanges(p, { live }), { disconnectedAt: 0 });
      continue;
    }
    if (live && p.inHand && !p.folded) {
      // Never forfeit a live hand to a dropped connection: an all-in player keeps their equity, and
      // their turns run on the normal clock with the time bank. Not dealt the next hand; the seat
      // cashes out once this hand is over.
      if (!p.away) Object.assign(p, awayChanges(p, { live }));
      continue;
    }
    cashOutSeat(table, p.id, `Disconnected from ${table.cfg.name}`);
    notifyWaitlist(table.cfg.id);
  }
}

function closeLiveTable(id, reason) {
  const entry = LIVE_TABLES.get(id);
  if (!entry) return;
  const { table } = entry;
  // Tournaments and Spins have their own rules for a hand that is cut off, and a paid cash table
  // returns to its last settled hand.
  if (!table.tournament && !table.spin && !usesOrganizerChips(table)) {
    const { handId } = table;
    for (const { id: userId, sessionId, amount } of table.voidHand()) {
      addTransactionEx(userId, 'chips_refund', amount, `Unfinished hand returned: ${table.cfg.name}`, 'USD', {
        sessionId, reference: `void:${handId}:${userId}`, onDuplicate: 'skip',
      });
    }
  }
  // The table is about to go, so a pending round bust cannot keep its seat: rank it now.
  for (const p of entry.table.humans()) cashOutSeat(entry.table, p.id, reason, { tableClosing: true });
  clearInterval(entry.timer);
  LIVE_TABLES.delete(id);
}

/** Close a live table completely, config included (used by tournament breaks). */
function clearTable(id) {
  const entry = LIVE_TABLES.get(id);
  if (entry) {
    clearInterval(entry.timer);
    LIVE_TABLES.delete(id);
  }
  CUSTOM_CFG.delete(id);
}

/** The tournament lobby lists at most this many players (the field can be thousands). */
const LOBBY_PLAYER_LIMIT = 500;

function configureReloads(id, rules, fallbackBuyin = 0) {
  const addonCost = rules.addon_chips > 0 ? (Number(rules.addon_cost) > 0 ? Number(rules.addon_cost) : Math.max(0, Number(fallbackBuyin) || 0)) : 0;
  db.prepare('UPDATE tournaments SET reentry_max=?,rebuy_max=?,rebuy_until_level=?,addon_chips=?,addon_cost=?,addon_fee=? WHERE id=?')
    .run(rules.reentry_max,rules.rebuy_max,rules.rebuy_until_level,rules.addon_chips,addonCost,rules.addon_fee,id);
}

const MAX_ACTIVE_HOSTED = 8;
const RESERVED_TICKET_LABEL = /^\s*target_stack:/i;
const CORE_CASH_CHIPS_CLOSED ='Core tournament types open for Play Money first; Cash Chip events use the classic builder for now.';

/**
 * Host one of the organizer core types (b.type) on the GG engine. Play Money only for now: the
 * GG engine has not been accepted end to end with Cash Chip charging and payouts yet. Satellite
 * targets are checked on the server: the same organizer's own open event in the same economy.
 */
function hostCoreTournament(u, b, res) {
  if (b.economy !== 'play_money') return json(res, 400, { error: CORE_CASH_CHIPS_CLOSED });
  const economy = 'play_money';
  if (b.table_size !== undefined && ![6, 8, 9].includes(b.table_size)) return json(res, 400, { error: 'Use 6, 8 or 9 seats per table.' });
  const maxPlayers = playerLimit(b.max_players);
  if (maxPlayers === null) return json(res, 400, { error: PLAYER_LIMIT_ERROR });
  const buyin = Math.max(0, Math.round(Number(b.buyin) || 0));
  const fee = Math.max(0, Math.round(Number(b.fee) || 0));
  const startingStack = Math.max(100, Math.round(Number(b.starting_stack) || 10000));
  if (![buyin, fee, startingStack, Number(b.bounty || 0)].every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 9_000_000_000)) return json(res, 400, { error: 'Use bounded whole Play Money chips.' });
  const startMs = b.start_at ? Date.parse(b.start_at) : Date.now() + 3600000;
  if (!Number.isFinite(startMs) || startMs <= Date.now()) return json(res, 400, { error: 'Choose a future tournament start time.' });
  const start = new Date(startMs).toISOString();
  let target = null;
  if (b.type === 'satellite') {
    target = db.prepare('SELECT * FROM tournaments WHERE id=?').get(String(b.target_tournament_id || '')) || null;
    const problem = satelliteTargetProblem(target, { organizerId: u.id, economy, satelliteStart: start });
    if (problem) return json(res, 400, { error: problem });
  }
  let columns;
  let phase = null;
  try {
    columns = organizerTournamentColumns({ ...b, buyin, starting_stack: startingStack, table_size: b.table_size ?? 9 }, { economy, target });
    const finalTarget = b.phase_target_id ? db.prepare('SELECT * FROM tournaments WHERE id=?').get(String(b.phase_target_id)) || null : null;
    phase = organizerPhaseSettings(b, { organizerId: u.id, startMs, finalTarget });
  }
  catch (error) { if (error.status === 400) return json(res, 400, { error: error.message }); throw error; }
  const name = String(b.name || `${u.nick}'s tournament`).trim().slice(0, 60) || `${u.nick}'s tournament`;
  const format = ['NLH', 'PLO'].includes(b.format) ? b.format : 'NLH';
  const game = format === 'PLO' ? 'omaha' : 'holdem';
  const blindSpeed = Math.max(1, Math.min(120, Math.round(Number(b.blind_speed) || 8)));
  const lateReg = Math.max(0, Math.min(600, Math.round(Number(b.late_reg ?? 90)) || 0));
  const id = `home-t-${u.id}-${randomBytes(16).toString('base64url')}`;
  const insertCore = (rowId, rowName, rowStart, rowLateReg, rowCols) => {
    db.prepare(`INSERT INTO tournaments (id,name,game,buyin,fee,gtd,start_at,status,max_players,entrants,starting_stack,blind_speed,late_reg,format,mode,bounty,ticket,enabled,owner_id,private,table_size,play_money)
      VALUES (?,?,?,?,?,0,?,'registering',?,0,?,?,?,?,?,0,'',1,?,1,?,1)`)
      .run(rowId, rowName, game, buyin, fee, rowStart, maxPlayers, startingStack, blindSpeed, rowLateReg, format, rowCols.mode, u.id, rowCols.seats_per_table);
    const keys = Object.keys(rowCols).filter((k) => k !== 'mode');
    db.prepare(`UPDATE tournaments SET ${keys.map((k) => `${k}=?`).join(',')} WHERE id=?`).run(...keys.map((k) => rowCols[k]), rowId);
  };
  const created = playMoneySetup({ create: () => {
    const neededSlots = phase?.kind === 'pair' ? 2 : 1;
    const active = db.prepare("SELECT COUNT(*) AS n FROM tournaments WHERE owner_id=? AND private=1 AND status NOT IN ('completed','cancelled')").get(u.id).n;
    if (active + neededSlots > MAX_ACTIVE_HOSTED) throw Object.assign(new Error(`You already have ${MAX_ACTIVE_HOSTED} active private tournaments`), { status: 400 });
    if (phase?.kind === 'pair') {
      const finalId = `home-t-${u.id}-${randomBytes(16).toString('base64url')}`;
      const phaseGroup = `org-phase-${u.id}-${finalId}`;
      const day1Name = `${name.slice(0, 52)} · Day 1`;
      const finalName = `${name.slice(0, 48)} · Final Day`;
      const day1Cols = { ...columns, phase_type: 'day1', phase_group: phaseGroup, day1_advance_pct: phase.day1_advance_pct, day1_carry_mode: phase.day1_carry_mode };
      const finalCols = {
        ...columns,
        reentry_max: 0, rebuy_max: 0, rebuy_until_level: 0, rebuy_cost: 0, rebuy_chips: 0, addon_cost: 0, addon_fee: 0, addon_chips: 0,
        phase_type: 'final', phase_group: phaseGroup, day1_advance_pct: phase.day1_advance_pct, day1_carry_mode: phase.day1_carry_mode,
      };
      insertCore(id, day1Name, start, lateReg, day1Cols);
      insertCore(finalId, finalName, phase.final_start_at, 0, finalCols);
      db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(u.login, 'host_tournament', JSON.stringify({ id, final_id: finalId, phase_group: phaseGroup, type: b.type }));
      return { id, final_id: finalId, phase_group: phaseGroup };
    }
    if (phase?.kind === 'flight') {
      const flightCols = { ...columns, phase_type: 'day1', phase_group: phase.phase_group, day1_advance_pct: phase.day1_advance_pct, day1_carry_mode: phase.day1_carry_mode };
      insertCore(id, name, start, lateReg, flightCols);
      db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(u.login, 'host_tournament', JSON.stringify({ id, phase_group: phase.phase_group, type: b.type }));
      return { id, phase_group: phase.phase_group };
    }
    insertCore(id, name, start, lateReg, columns);
    db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(u.login, 'host_tournament', JSON.stringify({ id, type: b.type }));
    return { id };
  } });
  return json(res, 200, { ok: true, ...created });
}

/**
 * Close late registration once the remaining field already fits the paid places.
 * Paid places follow the entry count, not the payout table: a satellite pays one
 * seat row however many places its field reaches.
 */
function closeAtMoney(room, remaining) {
  if (!room || !room.flights.length || room.tournament.itm_closed) return;
  const t = db.prepare('SELECT * FROM tournaments WHERE id=?').get(room.id);
  if (!t || t.status !== 'running' || !t.late_reg || t.chip_economy || isShowcaseId(t.id)
      || Date.now() > Date.parse(t.start_at) + t.late_reg * 60000) return;
  if (usesFormatPlayWallet(t) || isShortDeckBounty(t) || (!t.ticket && tournamentPrizePool(t) <= 0)) return;
  const entries = Math.max(Number(t.entrants) || 0, Number(room.tournament.entrants) || 0);
  if (remaining > paidPlaces(entries)) return;
  db.prepare('UPDATE tournaments SET itm_closed=1 WHERE id=?').run(t.id);
  room.tournament.itm_closed = 1;
}

function pendingHouseFlights(group) {
  return db.prepare(`SELECT * FROM tournaments WHERE enabled=1 AND phase_group=? AND phase_type='day1'
    AND status IN ('registering','running','paused')`).all(group).filter(isHouseEvent);
}

function waitingForFlights(t) {
  if (t.phase_type !== 'final' || !t.phase_group) return false;
  // A hosted final is a one-off. A house flight may already be advertising its next run.
  if (t.private) return !!db.prepare(`SELECT 1 FROM tournaments
    WHERE phase_group=? AND phase_type='day1' AND status IN ('registering','running','paused') LIMIT 1`).get(t.phase_group);
  return isHouseEvent(t) && pendingHouseFlights(t.phase_group).some(f =>
    f.status !== 'registering' || Date.parse(f.start_at) <= Date.parse(t.start_at));
}

function pendingPhaseEntries(group) {
  return phaseFundingTotal(db, group) > 0 || !!db.prepare(
    'SELECT 1 FROM tournament_phase_qualifiers WHERE phase_group=? AND claimed_by IS NULL LIMIT 1').get(group);
}

// An empty flight can roll past its final. Keep the final's daily slot, but put it
// after the last entry deadline. Once a flight is playing or has sent stacks or
// funds, later repeats must not keep pushing the current final back.
function alignHouseFinals() {
  const finals = db.prepare(`SELECT * FROM tournaments WHERE enabled=1 AND status='registering'
    AND phase_type='final' AND phase_group<>''`).all();
  for (const t of finals) {
    if (!isHouseEvent(t) || pendingPhaseEntries(t.phase_group)) continue;
    const flights = pendingHouseFlights(t.phase_group);
    if (!flights.length || flights.some(f => f.status !== 'registering')) continue;
    const deadline = Math.max(...flights.map(f => Date.parse(f.start_at) + Math.max(0, f.late_reg) * 60_000));
    if (Date.parse(t.start_at) <= deadline) {
      db.prepare("UPDATE tournaments SET start_at=? WHERE id=? AND status='registering'").run(nextDailyStart(t.start_at, deadline), t.id);
    }
  }
}

function finalCancellationProblem(t) {
  if (t?.phase_type !== 'final' || !t.phase_group) return null;
  if (t.status !== 'registering') {
    // The ordinary cancellation flow refunds direct entries, which a private final never has.
    return t.private && ['running','paused'].includes(t.status)
      ? 'This final has started. Settle the Day 1 qualifiers and prize funds before archiving it.' : null;
  }
  if (t.private && waitingForFlights(t)) return 'Cancel or finish its Day 1 flights before deleting the Final Day.';
  if (pendingPhaseEntries(t.phase_group)) {
    return 'This final has Day 1 qualifiers or prize funds. Keep the final open for settlement.';
  }
  return null;
}

function guaranteeLocked(t) {
  if (t.status === 'running' || t.status === 'paused') return true;
  if (t.status !== 'registering') return false;
  if (t.entrants > 0 || houseEventHadHumans(t.id)) return true;
  if (t.phase_type !== 'final' || !t.phase_group) return false;
  return phaseFundingTotal(db, t.phase_group) > 0 || !!db.prepare(`SELECT 1 FROM tournaments
    WHERE phase_group=? AND phase_type='day1' AND status IN ('registering','running','paused') AND entrants>0 LIMIT 1`).get(t.phase_group);
}

function finalLobbyRow(t, qualifiers) {
  if (t.phase_type !== 'final' || !t.phase_group) return t;
  // This is a display count. Pricing these seats as fresh entries would add a second buy-in.
  if (t.status === 'completed') {
    const saved = db.prepare(`SELECT json_array_length(result,'$.players') n FROM tournament_final_standings
      WHERE tournament_id=? AND run_id=?`).get(t.id, t.run_id);
    return { ...t, entrants: saved?.n ?? t.entrants, prizePool: tournamentPrizePool(t) };
  }
  if (t.status === 'running' || t.status === 'paused') {
    const field = loadResolvedPhaseQualifiers(db, t.phase_group, t.day1_carry_mode, phaseRunKey(t));
    return { ...t, entrants: field.length, prizePool: tournamentPrizePool(t) };
  }
  if (t.status !== 'registering') return t;
  const field = qualifiers ?? loadResolvedPhaseQualifiers(db, t.phase_group, t.day1_carry_mode);
  const funded = phaseFundingTotal(db, t.phase_group);
  return { ...t, entrants: field.length, prizePool: Math.max(t.gtd || 0, funded), overlay: Math.max(0, t.gtd - funded) };
}

function tournamentPrizePool(t) {
  if (isShortDeckBounty(t)) return playPool(t);
  if (isMysteryBattle(t)) return MYSTERY_BATTLE_RULES.prizePool;
  // Paid Flip stacks fund the Go pool (buy-in only, never fees), floored by the guarantee.
  const flipPool=paidFlipPrizePool(db,t);
  if (flipPool!==null) return flipPool;
  if (!t.chip_economy) {
    if (t.payout_curve === 'gg') return ggPrizePool(t);
    if (!bountyMode(t)) return prizePoolOf(t);
    const entrants = db.prepare('SELECT COALESCE(SUM(entry_count),0) n FROM tourney_award_entries WHERE tournament_id=? AND entry_id IS NOT NULL').get(t.id).n;
    return prizePoolOf({ ...t, entrants });
  }
  return db.prepare('SELECT prize_pool FROM organizer_chip_event_states WHERE tournament_id=?').get(t.id)?.prize_pool
    ?? db.prepare("SELECT COALESCE(SUM(buyin - ?),0) n FROM organizer_chip_tickets WHERE tournament_id=? AND state='redeemed'").get(bountyPart(t),t.id).n;
}

/**
 * Finished Play Money Hold'em PKO standings from settled PLAY receipts. ICM deal credits
 * (reference deal:<id>:...) add to the finisher's place row instead of replacing it.
 * Returns null unless every entrant has exactly one ranked receipt.
 */
function completedPlayPkoResults(t) {
  const bounties=completedBounties(db,t);
  const rows=db.prepare(`SELECT x.user_id AS id,u.nick,u.country,x.kind,x.memo,x.reference,x.amount AS payout
    FROM transactions x JOIN users u ON u.id=x.user_id WHERE x.tournament_id=? AND x.currency='PLAY'
    AND x.kind IN ('tourney_win','tourney_payout')`).all(t.id);
  const dealPrefix='deal:'+t.id+':';
  const isDeal=r=>r.kind==='tourney_payout' && r.reference?.startsWith(dealPrefix);
  const dealPaid=new Map();
  for(const r of rows.filter(isDeal)) dealPaid.set(r.id,(dealPaid.get(r.id)??0)+r.payout);
  const ranked=rows.filter(r=>!isDeal(r)).map(r=>({id:r.id,nick:r.nick,country:r.country,payout:r.payout+(dealPaid.get(r.id)??0),bounty:bounties.get(r.id) ?? 0,
    rank:r.kind==='tourney_win'?1:Number(/finished (\d+)(?:st|nd|rd|th)$/.exec(r.memo)?.[1]),
    finished:true,stack:0,isBot:rotation.isBot(r.id)})).sort((a,b)=>a.rank-b.rank);
  if(ranked.length!==t.entrants || new Set(ranked.map(p=>p.id)).size!==ranked.length ||
     !ranked.every((p,i)=>p.rank===i+1)) return null;
  return ranked;
}

function mysteryLobby(t,room,places) {
  const envelopes = room && bountyRegistrationClosed(t,room) ? bounties.open(t,places) : bounties.remaining(t);
  return { envelopesRemaining: envelopes.length, highestRemaining: envelopes.reduce((a,b)=>Math.max(a,b),0),
    envelopes: [...envelopes].sort((a,b)=>b-a) };
}

/** Mystery envelopes are drawn once every entry is in, so an event without re-entry that has sold its last seat stays closed. */
const soldOut = (t, room) => !t.reentry_max && room.tournament.entrants >= t.max_players;

function bountyRegistrationClosed(t,room) {
  return !!t.chip_economy || !!room.tournament.itm_closed || soldOut(t, room)
    || Date.now() > Date.parse(t.start_at) + Number(t.late_reg || 0) * 60000;
}

function saveBreakSettings(id, body) {
  for (const field of ['break_every_min', 'break_len_min']) {
    if (Number.isSafeInteger(body[field]) && body[field] >= 0 && body[field] <= 1440) {
      db.prepare(`UPDATE tournaments SET ${field}=? WHERE id=?`).run(body[field], id);
    }
  }
}

/**
 * A satellite seat's value: the entry cost (buy-in + fee) of the target event
 * named in `t.ticket` (by id or name, the next one to register first), or 0
 * when no such house event exists or the satellite is user-hosted, which pays
 * a single seat (tournament.js).
 */
function satelliteTicketValue(t) {
  // Only house satellites pay multiple seats, and only a house target sets their value:
  // a user-hosted event (owner_id/private) could otherwise copy the target's name with
  // a 1-chip entry and hand every player a seat ticket.
  if (t.mode !== 'SATELLITE' || !t.ticket || t.owner_id != null || Number(t.private) || Number(t.chip_economy)) return 0;
  const target = db.prepare(`SELECT buyin + fee AS value FROM tournaments
    WHERE (id = ? OR name = ?) AND id != ? AND COALESCE(mode, 'STANDARD') != 'SATELLITE'
      AND owner_id IS NULL AND COALESCE(private, 0) = 0 AND COALESCE(chip_economy, 0) = 0
    ORDER BY (status = 'registering') DESC, start_at LIMIT 1`).get(t.ticket, t.ticket, t.id);
  return Number(target?.value) || 0;
}

/** The shared descriptor every flight of one tournament hands to its table. */
function tournamentDescriptor(t) {
  const existing = t.chip_economy && bountyMode(t)
    ? db.prepare('SELECT contract FROM organizer_chip_event_states WHERE tournament_id=?').get(t.id) : null;
  const legacy = existing && !JSON.parse(existing.contract).fundedBounties;
  return {

    ...(!t.chip_economy && t.mode === 'SATELLITE' && /^target_stack:\d+$/.test(String(t.ticket || '')) ? { targetStack: Number(String(t.ticket).slice('target_stack:'.length)) } : {}),
    ...(isFlipGo(t) ? {finalTableSeats:9,registrationClosesAt:Date.parse(t.start_at)} : {}),
    ...(isShortDeckBounty(t) ? { progressiveBounty: true, finalTableSeats: 7, registrationClosesAt: registrationEnd(t) } : {}),
    ...reloadRules(t), itm_closed: t.itm_closed,
    prizePool: tournamentPrizePool(t),
    buyin: Number(t.buyin) || 0, fee: Number(t.fee) || 0,
    flipStages: Math.min(8, Math.max(1, Math.trunc(Number(process.env.FLIP_STAGES) || 1))),
    dealTimeoutMs: Math.min(300000, Math.max(1000, Number(process.env.ICM_TIMEOUT_MS) || 30000)),
    dealMaxPlayers: Math.min(8, Math.max(2, Math.trunc(Number(process.env.ICM_MAX_PLAYERS) || 4))),
    dealReservePercent: Math.min(99, Math.max(1, Number(process.env.ICM_RESERVE_PERCENT) || 5)),
    entrants: Number(t.entrants) || 0,
    level: 1,
    blindEvery: levelMinutes(t),
    mode: isFlipGo(t)?'STANDARD':t.mode || 'STANDARD',
    flipGoFinal:isFlipGo(t) && (t.goQualifiers != null || t.entrants!==9),
    goQualifiers:t.goQualifiers,
    legacyBounties: !!legacy || isShortDeckBounty(t),
    bounty: isShortDeckBounty(t) ? t.bounty : legacy ? JSON.parse(existing.contract).bounty : bountyPart(t),
    ...(bountyMode(t) && !legacy ? {
      bountyOf: id => bounties.head(t,id),
      bountyStakeOf: id => bounties.stake(t,id),
      mysteryPhase: victim => {
        const room = TOURNAMENT_ROOMS.get(t.id);
        if (!room) return undefined;
        return mysteryField({
          closed: bountyRegistrationClosed(t, room),
          remaining: room.knockoutPlace(victim),
          registrants: realRegistrants(t.id),
          places: room.payouts().length,
        });
      },
      settleBounty: (victim, winners, phase) => bounties.knockout(t, victim, winners, phase,
        (id, amount, source) => payFundedBounty(t, id, amount, source)),
    } : {}),
    ticket: t.ticket || '',
    ticketValue: satelliteTicketValue(t),
    name: t.name,
    ...baseBlinds(t),
    ...breakSchedule(t),
    levelStartedAt: Date.now(),
    playersLeft: null,
    managed: true,
    // How a rebuy/add-on is bought (GG HTTP routes or the legacy table socket) and the currency
    // those routes charge: the table shows prices from these, not from the table's wallet kind.
    ...reloadDescriptor(t, usesFormatPlayWallet),
    ...ggTournamentDescriptorPatch(t),
    ...(isMysteryBattle(t) ? mysteryBattleDescriptor(t) : {}),
  };
}

function tournamentTableConfig(t, tournament, index, seats) {
  return {
    id: flightTableId(t.id, index),
    name: t.name,
    game: isMysteryBattle(t) ? 'rush' : t.mode === 'FLIP' ? 'holdem' : tournamentGame(t),
    category: 'Tournament',
    sb: tournament.baseSb,
    bb: tournament.baseBb,
    ante: 0,
    min_buyin: t.starting_stack,
    max_buyin: t.starting_stack,
    seats,
    speed: 'Normal',
    tournamentId: t.id,
    ruleset: t.ruleset,
    play_money: t.play_money || 0, chip_economy: t.chip_economy || 0, owner_id: t.owner_id || null, private: t.private || 0,
    flightIndex: index,
    flightCount: 1,
    tournament,
  };
}

/** Persist a running room's seats, stacks, level and finishes for restart recovery. */
function saveTournamentRoom(room, opts = {}) {
  try {
    return ROOM_OWNER.save(room, opts);
  } catch (err) {
    console.error('tournament snapshot', room?.id, err);
    return { ok: false, reason: 'snapshot failed' };
  }
}

/** Debounce writes so a busy hand does not serialize the room on every stack change. */
function scheduleTournamentRoomSave(room) {
  ROOM_OWNER.schedule(room);
}

/**
 * A GG house event repeats daily under one ID, and entry numbers start again each run. Its
 * bounty receipts carry the run's start so the same knockout on another day is still paid.
 */
const ggRunKey = t => t?.payout_curve === 'gg' ? ':' + awardRunStamp(t) : t?.award_run ? ':' + t.award_run : '';
/** A GG-curve PKO or Mystery finish, or a Mystery Battle finish, also reports the player's bounty winnings (`bountyWon`). */
function ggFinishBounty(table, userId) {
  if (typeof userId !== 'number') return {};
  const t = db.prepare('SELECT id, mode, payout_curve, ruleset, start_at, award_run, bounty, bounty_variant FROM tournaments WHERE id=?').get(table.cfg.tournamentId);
  return finishBounty(t, table.tournament, userId);
}

function finishBounty(t, tournament, userId) {
  if (!reportsFinishBounty(t, tournament)) return {};
  return { bountyWon: bountyWonInRun(db, { tournamentId: t.id, userId, runKey: ggRunKey(t) }) };
}

/** The ledger reference of one progressive knockout: event, busted player, their entry and, for GG events, the run. */
function pkoReference(tournamentId, bustedId, entryNumber, event) {
  const entry = playEntry(db, { id: tournamentId }, bustedId)?.entries
    ?? getReentryRecord(db, tournamentId, bustedId)?.entries
    ?? entryNumber
    ?? 1;
  return `pko:${tournamentId}:${bustedId}:${entry}${ggRunKey(event)}`;
}

/**
 * GG Bubble Protection, as the lobby advertises it: a player who registered before the start and
 * busts in a protected place just outside the money gets the entry (buy-in and fee) back. One
 * place is protected from 10 entries, two from 100, and so on (ggBubbleProtectedPlaces). It
 * applies once registration is closed, when places are final. Promotional money, not pool money.
 */
function payGgBubbleProtection(t, room, { playerId, place, payout, ticket }) {
  if (t.payout_curve !== 'gg' || !t.bubble_protection || t.chip_economy || typeof playerId !== 'number') return;
  if (payout > 0 || ticket || room.isLateRegOpen()) return;
  const entrants = Number(db.prepare('SELECT entrants FROM tournaments WHERE id=?').get(t.id)?.entrants) || 0;
  const paid = room.payouts().filter(row => row.amount > 0 || row.ticket).length;
  const protectedPlaces = ggBubbleProtectedPlaces(entrants);
  if (!(protectedPlaces > 0) || place <= paid || place > paid + protectedPlaces) return;
  if (!getReentryRecord(db, t.id, playerId)?.early_bird) return;
  addTransaction(playerId, 'bubble_protection', Number(t.buyin) + Number(t.fee), `${t.name} — bubble protection`, usesFormatPlayWallet(t) ? 'PLAY' : 'USD',
    { tournamentId: t.id, reference: `bubble:${t.id}:${playerId}${ggRunKey(t)}`, onDuplicate: 'skip' });
}

/** Funded mystery bounty money that no knockout has drawn yet. */
function undrawnMysteryBounty(d) {
  if (!d?.mysteryFunded) return 0;
  if (d.mysteryPool) return (d.mysteryPool.envelopes || []).reduce((sum, amount) => sum + amount, 0);
  return Math.max(0, Number(d.mysteryBountyPool) || (Number(d.entrants) || 0) * (Number(d.bounty) || 0));
}

/**
 * Run the post-hand tick of every flight that has finished its hand, without dealing another.
 * A knockout is ranked and its bounty paid in that tick; a room saved or closed before it
 * would lose them, because the pots that decide a bounty exist only in memory.
 */
function settleFinishedHands(room, now = Date.now()) {
  room.reseating = true; // no new hand from here on
  for (const flight of room.flights) {
    const table = LIVE_TABLES.get(flight.id)?.table;
    if (table && !table.handInProgress() && table.nextHandAt > 0) { table.nextHandAt = now; table.tick(now); }
  }
}

/** A paid reload is saved with its debit, not on the save timer: a restart must never keep the charge and lose the chips. */
function saveTournamentRoomNow(room) {
  if (!ROOM_OWNER.save(room, { voidLiveHands: true }).ok) scheduleTournamentRoomSave(room);
}

function loadTournamentRoomState(tournamentId) {
  return loadRoomSnapshot(db, tournamentId);
}

function deleteTournamentRoomState(tournamentId) {
  deleteRoomSnapshot(db, tournamentId);
}

function settleDeferredPrizes(t, room) {
  if (t.chip_economy || !(t.reentry_max || t.rebuy_max || t.addon_chips)) return;
  const payouts = room.payouts();
  for (const finish of room.finished) {
    const row = payouts.find(row => row.place === finish.place);
    finish.payout = mttDealAward(room.mttDeal, finish.id) ?? (row?.amount || 0);
    if (typeof finish.id === 'number') {
      // A satellite seat below first place is a ticket, not cash.
      if (row?.ticket && !t.chip_economy) awardSatelliteTicket(finish.id, t.id, `Satellite ticket: ${t.ticket || t.name}`);
      else recordTournamentPrize(finish.id, t.id, 'tourney_payout', finish.payout, t.name + ' — finished ' + ordinal(finish.place));
      PROP_BETS.recordBust(t.id, finish.id, finish.place);
    }
  }
}

function satelliteReceipt(t, userId) {
  if (!t.target_tournament_id || !db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='satellite_target_receipts'").get()) return null;
  return db.prepare(`SELECT status,target_tournament_id FROM satellite_target_receipts
    WHERE source_tournament_id=? AND user_id=? AND ticket_reference=?`)
    .get(t.id, userId, 'satellite:ticket:' + t.id + satelliteRunKey(t)) || null;
}

// A target-stack qualifier leaves the table as soon as the award posts. Their seat
// can be gone before the tournament closes and is never a spectator redirect.
function satelliteResult(t, userId) {
  const reference = 'satellite:ticket:' + t.id + satelliteRunKey(t);
  const targetStack = /^target_stack:\d+$/.test(t.ticket || '');
  const won = db.prepare(`SELECT u.nick FROM transactions x JOIN users u ON u.id=x.user_id
    WHERE x.tournament_id=? AND x.user_id=? AND x.kind='satellite_win' AND x.reference=?`).get(t.id, userId, reference);
  if (won) {
    const saved = !targetStack && finalStandings(db, t)?.players.find(p => p.id === userId);
    return { id: userId, nick: won.nick, payout: saved?.payout ?? 0, ticket: targetStack ? 'Satellite ticket' : t.ticket,
      ...(saved?.rank ? { place: saved.rank } : { finish: 'Qualified' }) };
  }
  if (!targetStack || t.status !== 'completed') return null;
  const row = completedTargetStackResults(db, t, reference)?.find(p => p.id === userId);
  return row && { ...row, place: row.rank, finish: row.rank ? undefined : row.finish };
}

function qualifyingResult(t, player) {
  const final = db.prepare(`SELECT id FROM tournaments WHERE phase_type='final'
    AND phase_group=? AND enabled=1 ORDER BY start_at LIMIT 1`).get(t.phase_group);
  return { id: player.id, nick: player.nick, finish: 'Qualified', payout: 0,
    carriedStack: player.stack, finalId: final?.id };
}

function recoverFlightResult(ws, tableId, tournamentId) {
  if (typeof tableId !== 'string' || !tableId.startsWith('tourney-')) return false;
  // A retired table has no live room. Check the two possible flight IDs against
  // the indexed tournament records before reading any history.
  const slug = tableId.slice('tourney-'.length);
  const candidates = db.prepare(`SELECT * FROM tournaments WHERE id IN (?,?) AND NOT chip_economy
    AND ((mode='SATELLITE' AND status IN ('running','completed')) OR (phase_type='day1' AND status='completed'))`)
    .all(tournamentId || slug, tournamentId || slug.replace(/-\d+$/, ''));
  const t = candidates.find(row => row.id === tournamentId || db.prepare(
    'SELECT 1 FROM hands WHERE tournament_id=? AND table_id=? LIMIT 1').get(row.id, tableId));
  if (!t || !canViewTournament(t.id, ws.userId)) return false;
  if (t.phase_type === 'day1') {
    const claim = db.prepare(`SELECT nick,stack FROM tournament_phase_qualifiers
      WHERE phase_group=? AND source_tournament_id=? AND user_id=?`).get(t.phase_group, t.id+'@'+awardRunStamp(t), ws.userId);
    // Once the final settles it releases the claim, but the flight's result remains.
    const saved = !claim && finalStandings(db, t)?.players.find(p => p.id === ws.userId && p.carriedStack > 0);
    if (!claim && !saved) return false;
    const player = claim || { nick: saved.nick, stack: saved.carriedStack };
    sendTournamentFinish(ws, t, tableId, qualifyingResult(t, { ...player, id: ws.userId }));
    return true;
  }
  const result = satelliteResult(t, ws.userId);
  if (!result) return false;
  sendTournamentFinish(ws, t, tableId, result);
  return true;
}

// Send a player's own place before the flight can break, and again on a
// rejoin. A spectator must never receive somebody else's finish dialog.
function sendTournamentFinish(client, t, tableId, row, bounty = {}) {
  const { id, nick, place, payout, ticket } = row;
  if (client.readyState !== 1 || client.userId !== id) return;
  const seat = ticket && t.mode === 'SATELLITE' ? satelliteReceipt(t, id) : null;
  // Report only a posted refund for this player and run, including after a reconnect.
  const refund = t.bubble_protection && t.payout_curve === 'gg' && !t.chip_economy
    ? db.prepare("SELECT amount FROM transactions WHERE user_id=? AND tournament_id=? AND kind='bubble_protection' AND reference=?")
      .get(id, t.id, `bubble:${t.id}:${id}${ggRunKey(t)}`) : null;
  client.send(JSON.stringify({ type: 'tournament_finish', tableId, tournamentId: t.id,
    finish: { id, nick, place, payout, ticket, tableName: t.name, playChips: hasWholeChips(t),
      ...(row.finish ? { finish: row.finish } : {}),
      ...(row.carriedStack ? { carriedStack: row.carriedStack, finalId: row.finalId } : {}),
      ...(row.provisional ? { provisional: true } : {}),
      ...(seat ? { seatStatus: seat.status, targetId: seat.target_tournament_id } : {}),
      chipEconomy: !!t.chip_economy, ...bounty, ...(refund ? { bubbleRefund: refund.amount } : {}) } }));
}

// Re-entry, rebuy and add-on places are provisional until the last prize is settled.
// A retired flight has no LIVE_TABLES entry, but its sockets retain their subscriptions.
function publishDeferredFinishes(t, room) {
  if (!(t.reentry_max || t.rebuy_max || t.addon_chips) || t.chip_economy) return;
  const byPlayer = new Map(room.finished.map(row => [row.id, row]));
  const payouts = room.payouts();
  for (const client of wss.clients) {
    const row = byPlayer.get(client.userId);
    if (!row || !client.tables?.has(row.tableId)) continue;
    const ticket = payouts.find(p => p.place === row.place)?.ticket;
    sendTournamentFinish(client, t, row.tableId, { ...row, ticket, payout: finishAmount(room, row.id, row.payout) },
      finishBounty(t, room.tournament, row.id));
  }
}

function recoverTournamentFinish(ws, room, tableId) {
  const row = room.finished.find(r => r.id === ws.userId && r.tableId === tableId);
  if (!row || room.tableOf(ws.userId)) return false;
  const t = db.prepare('SELECT * FROM tournaments WHERE id=?').get(room.id);
  if (!t || !canViewTournament(room.id, ws.userId)) return false;
  // Re-entry can change a provisional place. Prefer the completed run's
  // saved award, which also includes any previously distributed deal share.
  const final = finalStandings(db, t)?.players.find(p => p.id === ws.userId);
  if (!final && (t.reentry_max || t.rebuy_max || t.addon_chips)) {
    if (!t.rebuy_max || t.status !== 'running' || t.reentry_max) return false;
    // Keep the result subscription without joining the table as a spectator.
    ws.tables.add(tableId);
    sendTournamentFinish(ws, t, tableId, { ...row, provisional: true, payout: 0 });
    return true;
  }
  const result = final ? { ...final, place: final.rank } :
    { ...row, payout: finishAmount(room, row.id, row.payout), ticket: room.payouts().find(p => p.place === row.place)?.ticket };
  sendTournamentFinish(ws, t, tableId, result, finishBounty(t, room.tournament, ws.userId));
  return true;
}

/** Build a live multi-table room; TournamentRoomOwner caches and restores it. */
function makeTournamentRoom(t) {
  const seats = isMysteryBattle(t) ? 5 : isFlipGo(t) ? 8 : (Number(t.seats_per_table) > 1 ? Number(t.seats_per_table) : (t.table_size ?? TOURNAMENT_SEATS));
  const room = new TournamentRoom({
    id: t.id,
    seats,
    maxTables: Math.floor(MAX_TOURNAMENT_PLAYERS / seats),
    tournament: tournamentDescriptor(t),
    ops: {
      ...(isMysteryBattle(t) ? { onFinalTable: (table) => {
        table.cfg.game = 'holdem'; table.game = 'holdem'; table.shortDeck = false; table.rush = false;
        table.tournament.mysteryBattleStage = 'final';table.tournament.mode='BOUNTY';table.mystery=false;table.bounty=1;
      } } : {}),
      closeTargetSatellite: (remaining = []) => {
        refundUndealtEntrants(t, room, remaining);
        db.prepare('DELETE FROM tourney_regs WHERE tournament_id=?').run(t.id);
        db.prepare("UPDATE tournaments SET status='completed' WHERE id=? AND status='running'").run(t.id);
        deleteTournamentRoomState(t.id);
        const results = completedTargetStackResults(db, t) || [];
        const byPlayer = new Map(results.map(row => [row.id, row]));
        for (const flight of room.flights) {
          for (const client of LIVE_TABLES.get(flight.id)?.clients || []) {
            const row = byPlayer.get(client.userId);
            if (row) sendTournamentFinish(client, t, flight.id, { ...row, place: row.rank, finish: row.rank ? undefined : row.finish });
          }
        }
      },
      persistSatelliteWinners: ({ tournamentId, winners }) => {
        // Busted places of a re-entry satellite were recorded provisionally; pay their seats and
        // the leftover cash now, as an event that plays to a single winner does.
        settleDeferredPrizes(t, room);
        if (t.chip_economy) {
          db.exec('BEGIN IMMEDIATE');
          try {
            for (const w of winners) {
              if (typeof w.id === 'number' && w.id > 0) {
                organizerChipEvents.awardTargetSeat({ organizerId: t.owner_id, tournamentId, userId: w.id });
              }
            }
            const leftover = organizerChipEvents.escrowBalance({ organizerId: t.owner_id, tournamentId });
            const lead = winners.find((w) => typeof w.id === 'number' && w.id > 0);
            if (leftover > 0 && lead) {
              organizerChipEvents.award({ organizerId: t.owner_id, tournamentId, userId: lead.id, amount: leftover, payoutId: 'satellite-remainder:1' });
            }
            organizerChipEvents.burnRemainder({ organizerId: t.owner_id, tournamentId });
            db.prepare('DELETE FROM tourney_regs WHERE tournament_id=?').run(tournamentId);
            db.prepare("UPDATE tournaments SET status='completed' WHERE id=? AND status='running'").run(tournamentId);
            db.exec('COMMIT');
          } catch (error) { db.exec('ROLLBACK'); pauseChipEvent(db, tournamentId, LIVE_TABLES); throw error; }
          deleteTournamentRoomState(tournamentId);
          return;
        }
        for (const w of winners) {
          if (typeof w.id === 'number' && w.id > 0) {
            awardSatelliteTicket(w.id, tournamentId, `Satellite ticket: ${w.ticket || t.ticket || t.name}`);
          }
        }
        db.prepare('DELETE FROM tourney_regs WHERE tournament_id=?').run(tournamentId);
        db.prepare("UPDATE tournaments SET status='completed' WHERE id=? AND status='running'").run(tournamentId);
        deleteTournamentRoomState(tournamentId);
        for (const winner of winners) {
          for (const client of LIVE_TABLES.get(winner.tableId)?.clients || []) {
            sendTournamentFinish(client, t, winner.tableId, { ...winner, place: null, finish: 'Qualified', payout: 0 });
          }
        }
      },
      // Once per run: a room restored from before the cutoff takes the cutoff again, and must
      // find the eliminated players' bounties already in the pool.
      addToPrizePool: (_r, amount, { places } = {}) => rollIntoPoolOnce(db, {
        tournamentId: t.id, run: awardRunStamp(t), kind: 'survival-rollover', amount, places,
        poolOf: () => tournamentPrizePool(db.prepare('SELECT * FROM tournaments WHERE id = ?').get(t.id)),
      }),
      onLateRegClosed: (_r, { now }) => {
        db.prepare('UPDATE tournaments SET registration_closed_at=? WHERE id=? AND COALESCE(registration_closed_at,0)=0').run(now, t.id);
      },
      // An early registrant who busted in a protected place while late registration was open
      // could not be refunded then (places were not final). The refund is keyed per player and
      // run, so looking at every final finish again pays each of them at most once.
      onPlacesFinal: (_r, { finished }) => {
        for (const finish of finished) payGgBubbleProtection(t, room, { playerId: finish.id, place: finish.place, payout: 0, ticket: null });
      },
      onReleasePendingBounty: (_r, { playerId, amount }) => {
        if (typeof playerId === 'number' && playerId > 0 && amount > 0) {
          addTransaction(playerId, 'tourney_bounty', amount, `ITM Bounty: ${t.name}`, usesFormatPlayWallet(t) ? 'PLAY' : 'USD', { tournamentId: t.id });
        }
      },
      onDay1Conclude: ({ tournamentId, phaseGroup, qualifiers }) => {
        // The flight's collected prize money plays out in the Final Phase, not here.
        const flight = db.prepare('SELECT * FROM tournaments WHERE id=?').get(tournamentId);
        if (flight && phaseGroup) recordPhaseFunding(db, { phaseGroup, sourceTournamentId: tournamentId, sourceRun: awardRunStamp(flight),
          amount: ggPrizePool(flight, { dropGuarantee: true }) });
        for (const q of qualifiers || []) {
          if (typeof q.id === 'number' && q.id > 0 && phaseGroup) {
            recordPhaseQualifier(db, {
              phaseGroup,
              sourceTournamentId: tournamentId,
              sourceRun: flight?.start_at ? awardRunStamp(flight) : '',
              userId: q.id,
              nick: q.nick || '',
              stack: q.stack,
              bounty: q.bounty || 0,
            });
          }
        }
        db.prepare('DELETE FROM tourney_regs WHERE tournament_id=?').run(tournamentId);
        db.prepare("UPDATE tournaments SET status='completed' WHERE id=? AND status='running'").run(tournamentId);
        deleteTournamentRoomState(tournamentId);
        const qualified = new Map(qualifiers.map(q => [q.id, q]));
        for (const { id } of room.flights) {
          for (const client of LIVE_TABLES.get(id)?.clients || []) {
            const player = qualified.get(client.userId);
            if (player) sendTournamentFinish(client, flight, id, qualifyingResult(flight, player));
          }
        }
      },
      ...(isShortDeckBounty(t)
        ? { entryNumber: (id) => playEntry(db, t, id)?.entries || 1 }
        : (t.reentry_max ? { entryNumber: (id) => getReentryRecord(db, t.id, id)?.entries || 1 } : {})),
      table: (id) => LIVE_TABLES.get(id)?.table || null,
      createTable: ({ tableId, index, tournament, seats: capacity = seats }) => {
        CUSTOM_CFG.set(tableId, tournamentTableConfig(t, tournament, index, capacity));
        return getLiveTable(tableId);
      },
      beforeBustBatch: (remaining) => closeAtMoney(room, remaining),
      closeTable: (id) => clearTable(id),
      broadcast: (id) => {
        const table = LIVE_TABLES.get(id)?.table;
        if (table) broadcastState(table);
      },
      checkpoint: () => {
        const saved = ROOM_OWNER.saveSnapshot(room);
        if (!saved.ok) throw new Error('Cannot checkpoint tournament: ' + saved.reason);
      },
      forfeitFlipLoser: (id) => {
        if (!t.chip_economy) forfeitTournamentEntry(id, t.id, t.name + ' — out in Flip');
      },
      atomic: t.chip_economy ? organizerChipEvents.atomic : undefined,
      creditDeal: ({id,amount,reference}) => {
        if (t.chip_economy) organizerChipEvents.award({ organizerId:t.owner_id, tournamentId:t.id, userId:id, amount, payoutId:`deal:${room.deal.id}:${id}` });
        else recordTournamentPrize(id,t.id,'tourney_payout',amount,t.name + ' — ICM deal',reference);
      },
      evictBot: (table, options) => evictTournamentBot(table, options),
      notifyPlayer: (userId, payload) => {
        for (const client of wss.clients) {
          if (client.readyState === 1 && client.userId === Number(userId)) client.send(JSON.stringify(payload));
        }
      },
      onBustGroup: (pending, group) => {
        if (!room.tournament.flipGoFinal) return;
        saveGoBustGroup(db,t.id,pending,group);
      },
      persistBust: ({ tableId, playerId, nick, place, payout, ticket }) => {
        if (isShortDeckBounty(t)) {
          const row = db.prepare('SELECT * FROM tournaments WHERE id=?').get(t.id);
          const record = playEntry(db,t,playerId);
          const paid = room.payouts().length;
          // Freeze the field before a protected finish or a prize can be claimed.
          if (place <= paid + protectedPlaces(row.entrants) && Date.now() < registrationEnd(row)) {
            row.registration_closed_at = Date.now();
            db.prepare('UPDATE tournaments SET registration_closed_at=? WHERE id=?').run(row.registration_closed_at,t.id);
            room.tournament.registrationClosesAt = row.registration_closed_at;
          }
          const refund = bubbleRefund(row,record,place,paid);
          if (refund) addTransaction(playerId,'bubble_protection',refund,t.name,'PLAY',
            { tournamentId:t.id, reference:`bubble:${t.id}:${record.entries}`, onDuplicate:'skip' });
        }
        payGgBubbleProtection(t, room, { playerId, place, payout, ticket });
        const provisional = !!(t.reentry_max || t.rebuy_max || t.addon_chips);
        if (!provisional) PROP_BETS.recordBust(t.id, playerId, place);
        if (t.chip_economy && ticket && t.mode === 'SATELLITE' && t.target_tournament_id) organizerChipEvents.awardTargetSeat({ organizerId: t.owner_id, tournamentId: t.id, userId: playerId });
        else if (t.chip_economy && payout > 0) organizerChipEvents.award({ organizerId: t.owner_id, tournamentId: t.id, userId: playerId, amount: payout, payoutId: `place:${place}` });
        const table = LIVE_TABLES.get(tableId)?.table;
        const u = db.prepare('SELECT * FROM users WHERE id = ?').get(playerId);
        if (u && isShortDeckBounty(t) && payout > 0) addTransaction(u.id,'tourney_payout',payout,t.name,'PLAY',
          {tournamentId:t.id, reference:`place:${t.id}:${playEntry(db,t,playerId)?.entries}`, onDuplicate:'skip'});
        else if (u && !provisional && !t.chip_economy && ticket) awardSatelliteTicket(u.id,t.id,`Satellite ticket: ${t.ticket || t.name}`);
        else if (u && !provisional && !room.goDeal?.completed && !t.chip_economy && !isShortDeckBounty(t)) recordTournamentPrize(u.id, t.id, 'tourney_payout', payout, `${t.name} — finished ${ordinal(place)}`);
        // Checkpoint only after every durable award write succeeds so a failed settlement stays retryable after restart.
        if (table) table.finished.push({ id: playerId, nick, place, payout });
        scheduleTournamentRoomSave(TOURNAMENT_ROOMS.get(t.id));
        // A PKO bust is told its bounty prize too, even out of the money (GG's finish with bounty).
        const finishBounty = table && !provisional ? ggFinishBounty(table, playerId) : {};
        if (!provisional && (payout > 0 || finishBounty.bountyWon > 0) && table) table.emit({ type: 'tourney_payout', id: playerId, nick, place, payout, playChips: isShortDeckBounty(t) || usesFormatPlayWallet(t), ...finishBounty });
        const offer = table && reentryOffer({ reentryMax: t.reentry_max, lateRegOpen: room.isLateRegOpen(), payout,
          entriesUsed: getReentryRecord(db, t.id, playerId)?.entries, buyin: t.buyin, fee: t.fee });
        if (table && !offer && provisional && t.rebuy_max && !t.reentry_max) {
          for (const client of LIVE_TABLES.get(tableId).clients) {
            sendTournamentFinish(client, t, tableId, { id: playerId, nick, place, payout: 0, provisional: true });
          }
        }
        if (table && !offer && !provisional && !ticket) {
          for (const client of LIVE_TABLES.get(tableId).clients) {
            sendTournamentFinish(client, t, tableId, { id: playerId, nick, place, payout: finishAmount(room, playerId, payout) }, finishBounty);
          }
        }
        if (offer) table.emit({ type: 'reentry_offer', playerId, tournamentId: t.id, ...offer });
      },
      // An event that lost every seat closes without a champion (see settleEmptyField).
      closeAbandoned: () => {
        if (t.chip_economy) {
          pauseChipEvent(db, t.id, LIVE_TABLES);
          throw new Error('Organizer chip event lost its field; reconcile before closing.');
        }
        // A registered player who neither busted nor was paid lost their seat with the field.
        // Closing would delete the only record of that stake, so the event is held for an
        // operator to reconcile instead. Bots are owed nothing.
        const finishedIds = new Set(room.finished.map((finish) => finish.id));
        const owedPlayers = db.prepare('SELECT user_id FROM tourney_regs WHERE tournament_id=?').all(t.id)
          .map((reg) => reg.user_id).filter((id) => !finishedIds.has(id) && !rotation.isBot(id));
        if (owedPlayers.length) {
          db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run('system', 'tournament_hold',
            `${t.name} lost its field with ${owedPlayers.length} player(s) still owed (${owedPlayers.join(',')}); held for reconcile`);
          return false;
        }
        // Finishes of a re-entry/rebuy/add-on event are only paid at the end: pay them now. Never
        // while the event is held: its pool or places can still change, and a prize is paid once.
        settleDeferredPrizes(t, room);
        db.prepare('DELETE FROM tourney_regs WHERE tournament_id=?').run(t.id);
        db.prepare("UPDATE tournaments SET status='completed' WHERE id=? AND status='running'").run(t.id);
        deleteTournamentRoomState(t.id);
        db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run('system', 'tournament_end', `${t.name} closed: no player left`);
        publishDeferredFinishes(t, room);
        return true;
      },
      persistWinner: ({ playerId, nick, prize, tableId }) => {
        settleDeferredPrizes(t, room);
        const payChampion = () => {
          if (bountyMode(t)) bounties.finish(t,playerId,(id,n,source)=>payFundedBounty(t,id,n,source));
        };
        if (!t.chip_economy) payChampion();
        if (t.chip_economy) {
          db.exec('BEGIN IMMEDIATE');
          try {
            payChampion();
            if (t.mode === 'SATELLITE' && t.target_tournament_id) {
              organizerChipEvents.awardTargetSeat({ organizerId: t.owner_id, tournamentId: t.id, userId: playerId });
              const leftover = organizerChipEvents.escrowBalance({ organizerId: t.owner_id, tournamentId: t.id });
              if (leftover > 0) organizerChipEvents.award({ organizerId: t.owner_id, tournamentId: t.id, userId: playerId, amount: leftover, payoutId: 'satellite-remainder:1' });
            } else if (prize > 0) {
              organizerChipEvents.award({ organizerId: t.owner_id, tournamentId: t.id, userId: playerId, amount: prize, payoutId: 'place:1' });
            }
            organizerChipEvents.burnRemainder({ organizerId: t.owner_id, tournamentId: t.id });
            clubEventResults.record(t.id, playerId, room.finished);
            db.prepare("UPDATE tournaments SET status='completed' WHERE id=?").run(t.id);
            db.exec('COMMIT');
          } catch (error) { db.exec('ROLLBACK'); pauseChipEvent(db, t.id, LIVE_TABLES); throw error; }
        }
        // Funded Mystery: when the field reaches one player before the money opens the envelopes
        // (a two- or three-entry event, or one hand that busts everyone else), nothing was drawn.
        // The champion won that final knockout, so the undrawn bounty money is theirs.
        const mysteryLeft = t.chip_economy || typeof playerId !== 'number' ? 0 : undrawnMysteryBounty(room.tournament);
        if (mysteryLeft > 0) {
          addTransaction(playerId, 'mystery_bounty', mysteryLeft, `${t.name} — undrawn mystery bounties`, usesFormatPlayWallet(t) ? 'PLAY' : 'USD',
            { tournamentId: t.id, reference: `mystery-remainder:${t.id}:${awardRunStamp(t)}`, onDuplicate: 'skip' });
          room.tournament.mysteryPool = { envelopes: [], drawn: [...(room.tournament.mysteryPool?.drawn || []), mysteryLeft] };
        }
        // Bounties of knockouts that a restart left without their pots (see onUnattributedBounty).
        const unclaimedBounty = t.chip_economy || typeof playerId !== 'number' ? 0 : Math.max(0, Math.floor(Number(room.tournament.unclaimedBounty) || 0));
        if (unclaimedBounty > 0) {
          addTransaction(playerId, 'bounty', unclaimedBounty, `${t.name} — bounties of knockouts interrupted by a restart`, usesFormatPlayWallet(t) ? 'PLAY' : 'USD',
            { tournamentId: t.id, reference: `unclaimed-bounty:${t.id}${ggRunKey(t)}`, onDuplicate: 'skip' });
          room.tournament.unclaimedBounty = 0;
        }
        const crownEdition = t.private && t.play_money && db.prepare(
          'SELECT start_at,owner_id FROM sunday_crown_events WHERE tournament_id=? AND owner_id=?'
        ).get(t.id,t.owner_id);
        const table = LIVE_TABLES.get(tableId)?.table;
        if (table) {
          const seat = table.seatOf(playerId);
          // Ocean KO: what the knockouts left in the funded bounty pool is the champion's too.
          if (seat?.player) table.claimOceanKoReserve(seat.player);
          if (seat?.player && (isShortDeckBounty(t) || room.tournament.progressiveBounty) && seat.player.bounty > 0) {
            addTransaction(playerId,'pko_winner_bounty',seat.player.bounty,t.name, (isShortDeckBounty(t) || usesFormatPlayWallet(t)) ? 'PLAY' : 'USD',
              { tournamentId:t.id,reference:`winner-head:${t.id}${ggRunKey(t)}`,onDuplicate:'skip' });
          }
          // A fixed-bounty knockout: nobody knocked the champion out, so their own bounty comes back to them.
          const fixedHead = !t.chip_economy && isFixedGgKnockout(t) ? Number(t.bounty) || 0 : 0;
          if (seat?.player && fixedHead > 0) {
            addTransaction(playerId, 'bounty', fixedHead, `${t.name} — own bounty`, usesFormatPlayWallet(t) ? 'PLAY' : 'USD',
              { tournamentId: t.id, reference: `winner-head:${t.id}${ggRunKey(t)}`, onDuplicate: 'skip' });
          }
        }
        const u = db.prepare('SELECT * FROM users WHERE id = ?').get(playerId);
        if (u && !t.chip_economy && t.mode === 'SATELLITE' && !room.tournament.targetStack) {
          awardSatelliteTicket(u.id, t.id, `Satellite ticket: ${t.ticket || t.name}`);
        } else if (u && !t.chip_economy && prize > 0) {
          if (isShortDeckBounty(t)) addTransaction(u.id,'tourney_win',prize,t.name,'PLAY',
            {tournamentId:t.id,reference:`win:${t.id}`,onDuplicate:'skip'});
          else if(!room.goDeal?.completed) recordTournamentPrize(u.id, t.id, 'tourney_win', prize, `Tournament win: ${t.name}`);
        }
        if (t.private && t.play_money) recordCrownPlaces(db, t.id, playerId, room.finished);
        db.prepare("UPDATE tournaments SET status = 'completed' WHERE id = ?").run(t.id);
        db.prepare('DELETE FROM tourney_regs WHERE tournament_id = ?').run(t.id);
        // Only what this final took when it started: a flight that concluded while it ran keeps
        // its qualifiers and its money for the next final.
        if (t.phase_type === 'final' && t.phase_group) releasePhaseEntries(db, t.phase_group, phaseRunKey(t));
        deleteTournamentRoomState(t.id);
        db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run('system', 'tournament_end',
          `${t.name} winner ${nick} ${prize || 0}${room.deal?.status === 'made' ? ' (ICM deal made)' : ''}`);
        publishDeferredFinishes(t, room);
        // A failed settlement is retried. Never add a wallet prize to the tournament stack
        // or publish a win until both the award and tournament completion have succeeded.
        if (table) {
          const award = { nick, id: playerId, prize: finishAmount(room, playerId, prize), playChips: isShortDeckBounty(t) || usesFormatPlayWallet(t),
            ...ggFinishBounty(table, playerId) };
          table.tournament.winner = { ...award, ...(room.deal?.status === 'made' ? {dealMade:true} : {}) };
          table.street = 'ended';
          table.nextHandAt = 0;
          if (t.mode === 'SATELLITE' && !t.chip_economy && !room.tournament.targetStack) {
            for (const client of LIVE_TABLES.get(tableId).clients) {
              sendTournamentFinish(client, t, tableId, { id: playerId, nick, place: 1, payout: 0, ticket: t.ticket });
            }
          }
          if (!crownEdition) table.emit({ type: 'tourney_win', ...award, tableName: table.cfg.name });
        }
        if (table && crownEdition) {
          const certificate = crownCertificates(db,playerId,crownEdition)[0];
          table.emit({ type:'tourney_win', id:playerId, nick, prize, tableName:table.cfg.name, playChips:true,
            ...(certificate ? { crownCertificate: certificate } : {}) });
        }
      },
    },
  });
  if(isFlipGo(t) && !t.chip_economy){
    room.goDeal=new GoDeal();
    const saved=db.prepare('SELECT receipt FROM go_deals WHERE event=?').get(t.id);
    if(saved)room.goDeal.completed=JSON.parse(saved.receipt);
  }
  return keepFinalStandings(db, room, { isBot: (id) => rotation.isBot(id) });
}

const ROOM_OWNER = new TournamentRoomOwner({
  rooms: TOURNAMENT_ROOMS,
  makeRoom: makeTournamentRoom,
  loadSnapshot: (id) => loadRoomSnapshot(db, id),
  saveSnapshot: (room, opts = {}) => {
    const cashChips = !!db.prepare('SELECT chip_economy FROM tournaments WHERE id=?').get(room.id)?.chip_economy;
    // A routine save is repeated after nearly every hand, so the tables do not wait for it. Events
    // played with a club's own chips always do: their save must match the chip ledger.
    if (opts.routine && !cashChips) return writeWithoutWaiting(db, () => saveRoom(room, opts, cashChips));
    return saveRoom(room, opts, cashChips);
  },
  deleteSnapshot: (id) => deleteRoomSnapshot(db, id),
});

function saveRoom(room, opts, cashChips) {
  if (db.prepare("SELECT 1 FROM tournaments WHERE id=? AND chip_economy=1 AND status='paused'").get(room.id)) return { ok: false, reason: 'financial reconciliation required' };
  // Cash Chip events reconcile chips hand by hand, so periodic saves keep the settled-hand snapshot;
  // reload purchases (rebuy/add-on) explicitly pass forReload so pendingChips are persisted atomically.
  const voidLiveHands = !!opts.voidLiveHands && (!!opts.forReload || !cashChips);
  const ownTransaction = !db.isTransaction;
  if (ownTransaction) db.exec('BEGIN IMMEDIATE');
  try {
    const result = saveRoomSnapshot(room, { liveTables: LIVE_TABLES, db, voidLiveHands });
    if (result.ok && cashChips) {
      const state = loadRoomSnapshot(db, room.id);
      state.chipRevision = chipEventRevision(db, room.id);
      db.prepare('UPDATE tourney_state SET state=? WHERE tournament_id=?').run(JSON.stringify(state), room.id);
    }
    if (ownTransaction) db.exec('COMMIT');
    return result;
  } catch (error) { if (ownTransaction) db.exec('ROLLBACK'); throw error; }
}

function ensureTournamentRoom(t) {
  if (t.chip_economy && t.status === 'paused') throw Object.assign(new Error('This tournament is paused for chip reconciliation.'), { status: 409 });
  return ROOM_OWNER.ensure(t);
}
function disposeTournamentRoom(tournamentId, options = {}) { return ROOM_OWNER.dispose(tournamentId, options); }

const handleAdminNervixPayRoute = createAdminNervixPayRoutes({
  db, getSetting, setSetting, nervixPayConnections, marketplaceAutomation, clubProvider, organizerClubs,
  reconcileClubEntries, billing: organizerBilling, json, requireAdmin, readBody,
});
const handleAdminOrganizersRoute = createAdminOrganizersRoutes({
  db, billing: organizerBilling, organizerClubs, organizerChips, tenantSubdomains, nervixPayConnections,
  publishSundayCrowns, enableSundayCrown, liveTables: LIVE_TABLES, json, requireAdmin, readBody,
});
const handleAdminCreatorsRoute = createAdminCreatorsRoutes({
  db, billing: organizerBilling, commerce: marketplaceCommerce, nervixPayConnections, getSetting,
  json, requireAdmin, readBody,
});
const handleAdminCasinoRoute = createAdminCasinoRoutes({
  db, getSetting, setSetting, bjHands: BJ_HANDS, crashRounds: CRASH_ROUNDS, addTransaction,
  slotCatalog, listSlotPlugins, getSlotPlugin, verifySlotPluginRtp, gamingo,
  funProvider: () => createGamingoFunProvider({ operatorId: process.env.GAMINGO_OPERATOR_ID, keyId: process.env.GAMINGO_KEY_ID, secret: process.env.GAMINGO_KEY_SECRET, aggregatorId: process.env.GAMINGO_AGGREGATOR_ID }),
  catalogOwner: process.env.GAMINGO_CATALOG_ORGANIZER_ID,
  platformDemoOwner: process.env.GAMINGO_PLATFORM_DEMO_OWNER,
  funJurisdiction: process.env.GAMINGO_FUN_JURISDICTION,
  json, requireAdmin, readBody,
});
const handleAdminSupportRoute = createAdminSupportRoutes({
  db, publicUser, liveTables: LIVE_TABLES, tournamentRooms: TOURNAMENT_ROOMS, roomOwner: ROOM_OWNER,
  cashOutSeat, refundTournamentEntry, bountyMode, bounties, chatService, notifyUser,
  billing: organizerBilling, organizerChips, organizerFunding, organizerFundingProviders, organizerChipSpin,
  nervixPayConnections, publishSundayCrowns, bjHands: BJ_HANDS, crashRounds: CRASH_ROUNDS,
  json, requireAdmin, readBody, readLog, issue: issueLimits, isConfirmed,
});
/** Tells an organizer, a day ahead, that an event cannot start on the credits they have. */
function organizerEventNotices(userId) {
  const soon = Date.now() + 86_400_000;
  return organizerBilling.entrantFeeOutlook(userId).filter((event) => event.short_cents > 0 && Date.parse(event.start_at) <= soon).map((event) => ({
    key: `event-credits:${event.id}:${event.start_at}`, kind: 'club', icon: '⚠️', title: `${event.name} needs more service credits`,
    body: `Its player fee is $${(event.fee_cents / 100).toFixed(2)}. Add $${(event.short_cents / 100).toFixed(2)} or the event cannot start and is cancelled an hour later.`,
    link: '/organiser?tab=nervixpay', created_at: new Date().toISOString(),
  }));
}
const handleSupportRequestRoute = createSupportRequestRoutes({ db, json, readBody, requireUser, requireAdmin, notifyUser });

/**
 * Flip a tournament from registering to running and seat its whole field.
 * Every registrant gets a seat, online or not; whoever is not at the table yet
 * is blinded out until they open it. Returns false when another caller won the
 * race to start the event.
 */
function startTournament(t) {
  if(isMysteryBattle(t) && (Date.now()<Date.parse(t.start_at)||realRegistrants(t.id)!==18||t.buyin+t.fee!==100))return false;
  if(isFlipGo(t))return Date.now()>=Date.parse(t.start_at)&&flipEvents.start(t);
  if (isShortDeckBounty(t) && (Date.now()<Date.parse(t.start_at) || t.entrants<3)) return false;
  if (t.chip_economy && (!chipEconomyEnabled || Date.parse(t.start_at) > Date.now())) return false;
  let phaseQualifiers = null;
  if (t.phase_type === 'final' && t.phase_group) {
    if (waitingForFlights(t)) return false;
    phaseQualifiers = loadResolvedPhaseQualifiers(db, t.phase_group, t.day1_carry_mode || 'best');
    if (!phaseQualifiers.length) return false;
    // The final pays what its Day 1 flights collected; its guarantee is the floor, not the whole pool.
    const funded = phaseFundingTotal(db, t.phase_group);
    db.prepare("UPDATE tournaments SET extra_prize_pool=? WHERE id=? AND status='registering'").run(funded, t.id);
    t = { ...t, extra_prize_pool: funded };
  }
  // Players at the four-table limit will not be seated, so they do not count toward the field:
  // with them counted, an event could start with a single player at a table that never deals.
  const overLimitIds = phaseQualifiers ? new Set() : overTableLimitIds(t);
  if (!phaseQualifiers && t.status === 'registering' && belowMinimumField(t, overLimitIds.size)) { cancelUnderfilledTournament(t); return false; }
  let flipped;
  db.exec('BEGIN IMMEDIATE');
  try {
    const current = db.prepare('SELECT * FROM tournaments WHERE id=?').get(t.id);
    if (current?.status !== 'registering') { db.exec('ROLLBACK'); return false; }
    if (t.chip_economy) {
      const started = organizerChipEvents.startEvent({ organizerId: t.owner_id, tournamentId: t.id, excludeUserIds: overLimitIds });
      if (Number.isSafeInteger(started?.entrants)) t = { ...t, entrants: started.entrants };
    }
    if (bountyMode(current)) {
      const entrants = db.prepare(`SELECT user_id FROM tourney_regs WHERE tournament_id=?
        AND (entry_id IS NOT NULL OR ?=1)`).all(t.id, t.chip_economy || 0);
      for (const p of entrants) bounties.enter(current,p.user_id);
    }
    if (process.env.GGPOKER_TOURNAMENT_PLAYER_METERING !== 'off' && usageBilling && current.private && current.owner_id && !current.play_money && Number(t.entrants) > 0) {
      organizerBilling.chargeTournamentEntrants({ userId: current.owner_id, tournamentId: current.id, entrants: Number(t.entrants) });
    }
    flipped = db.prepare("UPDATE tournaments SET status = 'running' WHERE id = ? AND status = 'registering'").run(t.id);
    // The final that starts takes the qualifiers and funding waiting for it, in the same step
    // as it starts. What Day 1 flights record from now on belongs to the next final.
    if (flipped.changes && t.phase_type === 'final' && t.phase_group) claimPhaseEntries(db, t.phase_group, phaseRunKey(t));
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    if (t.chip_economy && t.mode === 'SATELLITE' && ['satellite_target_invalid', 'satellite_prize_pool_too_small', 'event_needs_players'].includes(error?.code)) {
      cancelUnderfilledTournament(t);
      return false;
    }
    throw error;
  }
  if (!flipped.changes) return false;
  // A club event has already given these entries back, so their side bets go back here too.
  if (t.chip_economy) for (const userId of overLimitIds) {
    try { PROP_BETS.withdraw(t.id, userId); } catch (error) { console.error('tournament over-limit side bet', t.id, userId, error); }
  }
  // /play may have cached a registering room with an older prize pool.
  const cached = TOURNAMENT_ROOMS.get(t.id);
  if (cached) Object.assign(cached.tournament, {prizePool:tournamentPrizePool(t), entrants:t.entrants});
  const room = ensureTournamentRoom(t);
  // Level 1 runs from the real start, even for a room cached while registering.
  room.startClock();
  const registrants = phaseQualifiers
    ? phaseQualifiers.map((q) => {
      const u = db.prepare('SELECT id, nick, avatar FROM users WHERE id=?').get(q.userId);
      return {
        id: q.userId,
        nick: u?.nick || q.nick || `Player ${q.userId}`,
        avatar: u?.avatar || '',
        goStack: q.stack,
        bounty: q.bounty,
        scheduleBot: false,
      };
    })
    : withChosenStacks(t, withEarlyBirdChips(t, db.prepare(`SELECT u.id, u.nick, u.avatar, EXISTS(SELECT 1 FROM play_rotation_bots b WHERE b.user_id=u.id) AS scheduleBot FROM tourney_regs r JOIN users u ON u.id = r.user_id
    WHERE r.tournament_id = ? ORDER BY r.created_at, r.rowid`).all(t.id)));
  // G28: four tournament tables at once is the limit. Registering for a fifth event before any
  // of them starts passes the check at registration, so it is enforced again here: the player
  // is not seated at a fifth table and the entry is refunded. A qualifier's Final Phase seat and
  // a satellite winner's reserved seat are never taken away.
  const overLimit = registrants.filter(r => overLimitIds.has(r.id));
  const seating = room.seatRegistrants(registrants.filter(r => !overLimitIds.has(r.id)), { stack: t.starting_stack });
  const seated = seating.seated;
  const failed = [...seating.failed, ...overLimit.map(r => ({ id: r.id, error: `Already playing ${MAX_CONCURRENT_TOURNAMENT_TABLES} tournament tables; entry refunded` }))];
  // A free house event that cannot fill one table deals its players in against bots,
  // so a lone registrant does not sit at a dead table. Events with prize money never do.
  if (seated.length > 0 && seated.length < room.seats && canTopUpWithBots(t, tournamentPrizePool(t))) {
    room.seedBots(room.seats - seated.length);
  }
  if (seated.length) closeAtMoney(room, room.playersRemaining());
  scheduleTournamentRoomSave(room);
  for (const seat of seated) notifyTournamentStarted(t, seat.id, seat.tableId, seat.index);
  refundUnseatedEntries(t, room, failed, 'tournament start seat');
  return true;
}

/** N-Stack: each registrant starts with the number of stacks they chose when they registered. */
function withChosenStacks(t, registrants) {
  if (!((Number(t.n_stacks) || 1) > 1)) return registrants;
  const chosen = new Map(db.prepare('SELECT user_id, start_stacks FROM tournament_reentries WHERE tournament_id=?').all(t.id).map(row => [row.user_id, row.start_stacks]));
  return registrants.map(r => (chosen.get(r.id) > 1 ? { ...r, startStacks: chosen.get(r.id) } : r));
}

/** Players who registered before the start of an early-bird event begin with the advertised bonus chips. */
function withEarlyBirdChips(t, registrants) {
  const bonus = Number(t.early_bird_pct) > 0 ? ggEarlyBirdBonusChips(t.starting_stack, t.early_bird_pct) : 0;
  if (!(bonus > 0)) return registrants;
  const early = new Set(db.prepare('SELECT user_id FROM tournament_reentries WHERE tournament_id=? AND early_bird=1').all(t.id).map(row => row.user_id));
  return registrants.map(r => early.has(r.id) ? { ...r, goStack: Number(t.starting_stack) + bonus } : r);
}

/**
 * An event that may not deal its players in against bots needs two real players to start, and an
 * organizer's satellite enough entries to fund one seat (minimumField).
 * Demo events seat their own bots, and Cash Chip events refund through organizer tickets.
 */
function belowMinimumField(t, notSeated = 0) {
  if (isShowcaseId(t.id)) return false;
  // A Cash Chip satellite whose target was cancelled or closed, or whose seatable field cannot fund one seat, refunds like an underfilled one.
  if (t.chip_economy) return t.mode === 'SATELLITE' && Number(t.target_buyin) > 0
    && (Math.max(0, realRegistrants(t.id) - notSeated) < minimumField(t) || !organizerChipEvents.satelliteTarget(t));
  return !fieldCanStart({ registrants: realRegistrants(t.id), notSeated, minimum: minimumField(t),
    botsMayFill: canTopUpWithBots(t, tournamentPrizePool(t)) });
}

/**
 * G28: registrants who already sit at four tournament tables. They are not seated at a fifth
 * and their entry is refunded. A satellite winner's reserved seat is never taken away.
 */
function overTableLimitIds(t) {
  if (t.payout_curve !== 'gg') return new Set();
  const regs = db.prepare(`SELECT r.user_id AS id, r.entry_id, EXISTS(SELECT 1 FROM play_rotation_bots b WHERE b.user_id=r.user_id) AS scheduleBot
    FROM tourney_regs r WHERE r.tournament_id=?`).all(t.id);
  return new Set(regs.filter(r => !r.scheduleBot && !String(r.entry_id || '').startsWith('satellite:')
    && countUserLiveTournamentSeats(TOURNAMENT_ROOMS, LIVE_TABLES, r.id) >= MAX_CONCURRENT_TOURNAMENT_TABLES).map(r => r.id));
}

/** The organizer of an event that never started gets its setup fee back. Safe to repeat. */
function refundSetupFee(t) {
  if (t.owner_id) organizerBilling.refundTournamentSetup({ userId: t.owner_id, tournamentId: t.id });
}

/** Cancel an unstarted Cash Chip event and return every ticket's chips to its holder. */
function cancelChipTournament(t, action, detail) {
  organizerChipEvents.cancelEvent({ organizerId: t.owner_id, tournamentId: t.id }, { action, detail });
  disposeTournamentRoom(t.id, { force: true });
  TOURNAMENT_ROOMS.delete(t.id);
  deleteTournamentRoomState(t.id);
}

/**
 * Close an event below its minimum field and refund every entry. A house event repeats at
 * its next daily start; any other event is cancelled. Only the caller that moves the event
 * out of registration refunds, so the scheduler and /play cannot refund twice.
 */
function cancelUnderfilledTournament(t, now = Date.now()) {
  if (t.chip_economy) { cancelChipTournament(t, 'cancel_underfilled_tournament', { chipEconomy: true }); return; }
  const house = isHouseEvent(t);
  let closed = false;
  const close = () => {
    const moved = house
      ? db.prepare("UPDATE tournaments SET start_at=? WHERE id=? AND status='registering'").run(nextDailyStart(t.start_at, now), t.id)
      : db.prepare("UPDATE tournaments SET status='cancelled' WHERE id=? AND status='registering'").run(t.id);
    closed = moved.changes > 0;
    if (closed && !house) refundSetupFee(t);
    return closed;
  };
  const refunded = refundUnderfilledTournament(t, close);
  if (!closed) return;
  disposeTournamentRoom(t.id, { force: true });
  TOURNAMENT_ROOMS.delete(t.id);
  deleteTournamentRoomState(t.id);
  db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)')
    .run('system', 'tournament_cancel', `${t.name}: fewer than ${minimumField(t)} players, ${refunded} entries refunded${house ? ', repeats tomorrow' : ''}`);
}

/**
 * A registrant the room could not seat never keeps paying for the event: refund the entry,
 * then take it back out of the live room's prize pool and entrant count, which pay the field.
 */
function refundUnseatedEntries(t, room, failed, context) {
  if (!failed.length) return;
  for (const miss of failed) {
    console.error(context, t.id, miss.id, miss.error);
    try { refundTournamentEntry(miss.id, t, bountyMode(t) ? { bounty: id => bounties.withdraw(t, id) } : {}); PROP_BETS.withdraw(t.id, miss.id); } catch (error) { console.error('tournament unseated refund', t.id, miss.id, error); }
  }
  if (syncRoomField(t, room)) scheduleTournamentRoomSave(room);
}

/** Bring the live room's prize pool and entrant count, which pay the field, back in line after a refund. */
function syncRoomField(t, room) {
  const current = db.prepare('SELECT * FROM tournaments WHERE id=?').get(t.id);
  if (!current) return false;
  room.tournament.prizePool = tournamentPrizePool(current);
  room.tournament.entrants = Number(current.entrants) || 0;
  return true;
}

/**
 * A Target Stack Satellite closes with one entrant left. One who sat down during the hand that
 * ended it paid and was never dealt a card: give that entry back before the registrations go.
 * A failure here is logged and never stops the close. The room is not saved: the close deletes
 * its state next.
 */
function refundUndealtEntrants(t, room, remaining) {
  try {
    const undealt = undealtEntrants(db, t.id, remaining);
    if (!undealt.length) return;
    for (const player of undealt) {
      refundTournamentEntry(player.id, t, { memo: `Not dealt in ${t.name}` });
      PROP_BETS.withdraw(t.id, player.id);
    }
    syncRoomField(t, room);
  } catch (error) { console.error('target satellite undealt refund', t.id, error); }
}

/** True when the player already held an entry that is now spent (busted or left); refunds clear it. */
function hasSpentEntry(id, userId) {
  return !!db.prepare('SELECT 1 FROM tourney_award_entries WHERE tournament_id=? AND user_id=? AND entry_id IS NOT NULL').get(id, userId);
}

/**
 * A late registrant in a running event is dealt in at once, the way the field was
 * at the start: away and sitting out until they open the table, with no bots added.
 * Their buy-in joins the live room's prize pool and entrant count.
 */
function seatLateRegistrant(id, user, { startStacks = 1 } = {}) {
  const t = db.prepare('SELECT * FROM tournaments WHERE id=?').get(id);
  if (!t || t.status !== 'running') return true;
  const room = ensureTournamentRoom(t);
  const { seated, failed } = room.seatRegistrants([{ id: user.id, nick: user.nick, avatar: user.avatar, startStacks }], { stack: t.starting_stack });
  if (failed.length || seated[0]?.reconnect) throw Object.assign(new Error(failed[0]?.error || 'Already seated'), {status:409});
  Object.assign(room.tournament, {prizePool:tournamentPrizePool(t), entrants:t.entrants});
  room.updatePlacesAfterEntry(user.id);
  closeAtMoney(room, room.playersRemaining());
  if (!ROOM_OWNER.save(room, {voidLiveHands:true}).ok) throw new Error('Could not save late seat');
  return seated[0];
}

/**
 * A running event is full when its seated players fill the seats, so a bust frees
 * a seat for a late entry or re-entry. Before the start every entry holds a seat.
 */
function tournamentIsFull(t, room) {
  const seats = Math.min(Number(t.max_players) || 0, MAX_TOURNAMENT_PLAYERS);
  if (!room) return (t.status === 'registering' && t.entrants >= t.max_players) || realRegistrants(t.id) >= seats;
  if (t.mode === 'MYSTERY' && soldOut(t, room)) return true;
  return Math.max(room.playersRemaining(), realRegistrants(t.id)) >= seats;
}

// The registration route can make space by withdrawing sponsored entries before play.
// Quote that capacity without changing any registrations on a list or lobby read.
function fullForNewEntry(t, room) {
  if (!tournamentIsFull(t, room)) return false;
  if (!rotationEnabled || t.status !== 'registering' || !houseBotTarget(t)) return true;
  const replaceable = db.prepare(`SELECT COUNT(*) n ${REPLACEABLE_BOT_REGS}`).get(t.id).n;
  return realRegistrants(t.id) - replaceable >= Math.min(t.max_players, MAX_TOURNAMENT_PLAYERS);
}

/** Registrations an event holds now, bots included. */
function realRegistrants(id) {
  return db.prepare('SELECT COUNT(*) n FROM tourney_regs WHERE tournament_id=?').get(id).n;
}

/** Move a house event to its next daily start, closing whatever empty room it had. */
function rescheduleHouseEvent(t, now = Date.now()) {
  disposeTournamentRoom(t.id, { force: true });
  TOURNAMENT_ROOMS.delete(t.id);
  deleteTournamentRoomState(t.id);
  db.prepare("UPDATE tournaments SET status='registering', start_at=? WHERE id=? AND status IN ('registering','running')")
    .run(nextDailyStart(t.start_at, now), t.id);
}

/** Registering house event: start it when due with players, otherwise repeat it tomorrow. */
function applyHouseEvent(t, now = Date.now()) {
  const registrants = t.phase_type === 'final' && t.phase_group
    ? loadResolvedPhaseQualifiers(db, t.phase_group, t.day1_carry_mode || 'best').length
    : realRegistrants(t.id);
  const action = houseEventAction(t, { now, registrants, humansSeated: 0 });
  if (action === 'start') startTournament(t);
  else if (action === 'reschedule' && !waitingForFlights(t)) rescheduleHouseEvent(t, now);
}

/** True once a real player has held an entry (refunded entries excluded). Seat-taking removes the registration row, not this. */
function houseEventHadHumans(id) {
  return !!db.prepare('SELECT 1 FROM tourney_award_entries WHERE tournament_id=? AND entry_id IS NOT NULL LIMIT 1').get(id);
}

/** Close a running house event whose real players are all out; only bots were left playing. */
function completeHouseEvent(t) {
  const room = (t.reentry_max || t.rebuy_max || t.addon_chips) ? ensureTournamentRoom(t) : null;
  db.exec('BEGIN IMMEDIATE');
  try {
    const done = db.prepare("UPDATE tournaments SET status='completed' WHERE id=? AND status='running'").run(t.id);
    if (!done.changes) { db.exec('ROLLBACK'); return; }
    settleDeferredPrizes(t, room);
    if (bountyMode(t)) bounties.finish(t, null, (id, n, source) => payFundedBounty(t, id, n, source));
    db.prepare('DELETE FROM tourney_regs WHERE tournament_id=?').run(t.id);
    db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run('system', 'tournament_end', `${t.name} closed: no players left`);
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  const played = room ?? TOURNAMENT_ROOMS.get(t.id);
  if (played) recordStandings(db, played, { isBot: (id) => rotation.isBot(id) });
  disposeTournamentRoom(t.id, { force: true });
  TOURNAMENT_ROOMS.delete(t.id);
  deleteTournamentRoomState(t.id);
}

/**
 * A completed house event comes back registering at its next daily start, as a
 * fresh run: Last Longer bets on the finished run settle first, and its entries
 * no longer count as spent or as "had players" for the new day.
 */
function recurHouseEvent(t, now = Date.now()) {
  PROP_BETS.sweep();
  db.prepare("UPDATE tournaments SET status='registering', start_at=?, entrants=0, max_players=MIN(max_players,?) WHERE id=? AND status='completed'")
    .run(nextDailyStart(t.start_at, now), MAX_TOURNAMENT_PLAYERS, t.id);
}

/**
 * Cancelling a play-money event that has not finished (delete or disable) gives
 * every unspent buy-in back once (refundTournamentEntries). Mid-event, the players
 * still in are refunded in full and the room's stacks are void; prizes already paid
 * stand. Cash Chip events cancel through their owner workflow instead.
 */
function refundCancelledTournament(t, memo) {
  if (!t || t.chip_economy || !['registering', 'running'].includes(t.status)) return 0;
  return refundTournamentEntries(t, memo, bountyMode(t) ? { bounty: users => bounties.cancel(t, users) } : {});
}

/**
 * Running house events: one that started empty goes back to the schedule; one whose
 * real players have all busted or left is closed instead of being wiped back to registering.
 * Completed house events repeat at their next daily start once their room has closed.
 */
function fundedCustomFlip(id){return !!(rotationEnabled && id && db.prepare("SELECT 1 FROM play_rotation_slots WHERE id=? AND format='flip'").get(id));}
function repairStuckHouseEvents(now = Date.now()) {
  for (const t of db.prepare("SELECT * FROM tournaments WHERE status IN ('running','completed') AND enabled=1").all()) {
    if (!isHouseEvent(t)) continue;
    const room = TOURNAMENT_ROOMS.get(t.id);
    // Bots entered in a house event are its field: they play on after the last person is out.
    const humansSeated = room?.alivePlayers().filter((p) => !p.isBot || (houseBotTarget(t) && p.scheduleBot)).length || 0;
    const action = houseEventAction(t, {
      now, registrants: realRegistrants(t.id), humansSeated, hadHumans: houseEventHadHumans(t.id), roomLoaded: !!room,
    });
    try {
      if (action === 'reschedule') rescheduleHouseEvent(t, now);
      else if (action === 'complete') completeHouseEvent(t);
      else if (action === 'recur') recurHouseEvent(t, now);
    } catch (err) { console.error('house event repair', t.id, action, err); }
  }
}

/** A demo event's bot-only flight stays open while the event is still being played. */
function keepsShowcaseFlight(table) {
  const id = table.cfg.tournamentId;
  return ((showcaseEnabled() && isShowcaseId(id)) || (id?.startsWith('play-rotation-') || fundedCustomFlip(id)) || table.occupiedSeats().some((s) => s.player?.scheduleBot)) && !TOURNAMENT_ROOMS.get(id)?.winner;
}

/** Start a demo event: seat any registered humans, then fill the flights with bots. */
function startShowcaseTournament(t) {
  const started = startTournament(t);
  const current = db.prepare('SELECT * FROM tournaments WHERE id=?').get(t.id);
  if (!started && current?.status !== 'running') return false;
  const room = ensureTournamentRoom(current);
  seedShowcaseBots(room, current);
  scheduleTournamentRoomSave(room);
  return true;
}

/**
 * Seat the demo field (the bots listed as registrants) while nobody has finished yet.
 * Once places have been given, the field is what it is: bots never come back mid-event.
 */
function seedShowcaseBots(room, t) {
  if (room.winner || room.finished.length || room.alivePlayers().some((p) => p.isBot)) return 0;
  return room.seedBots(SHOWCASE_RULES.bots, showcaseRegistrants(t).map((r) => r.nick));
}

/** True while a human is registered for, seated in or watching a demo event. */
function showcaseHasHumans(id) {
  if (db.prepare('SELECT 1 FROM tourney_regs WHERE tournament_id=? LIMIT 1').get(id)) return true;
  const room = TOURNAMENT_ROOMS.get(id);
  if (!room) return false;
  if (room.alivePlayers().some((p) => !p.isBot)) return true;
  return room.flights.some((f) => (LIVE_TABLES.get(f.id)?.clients.size || 0) > 0);
}

/** Close a demo event: its tables, room, snapshot and any (free) registrations. */
function closeShowcaseTournament(id) {
  disposeTournamentRoom(id, { force: true });
  TOURNAMENT_ROOMS.delete(id);
  db.prepare("UPDATE tournaments SET status='completed' WHERE id=? AND status IN ('registering','running')").run(id);
  db.prepare('DELETE FROM tourney_regs WHERE tournament_id=?').run(id);
  deleteTournamentRoomState(id);
}

/** With the keeper off, leftover demo events are closed instead of left half-alive. */
function closeShowcaseTournaments() {
  const rows = db.prepare("SELECT id FROM tournaments WHERE id LIKE 'showcase-%' AND status IN ('registering','running')").all();
  for (const { id } of rows) {
    try { closeShowcaseTournament(id); } catch (err) { console.error('showcase close', id, err); }
  }
}

/** Ids are never reused: a per-game counter that only moves forward. */
function showcaseSequence() {
  const stored = getSetting('showcase_seq', {}) || {};
  const seqs = new Map(SHOWCASE_FORMATS.map((f) => [f.key, Number(stored[f.key]) || 0]));
  for (const { id } of db.prepare("SELECT id FROM tournaments WHERE id LIKE 'showcase-%'").all()) {
    const m = /^showcase-([a-z]+)-(\d+)$/.exec(id);
    if (m && seqs.has(m[1])) seqs.set(m[1], Math.max(seqs.get(m[1]), Number(m[2])));
  }
  return {
    next: (fmt) => { const n = seqs.get(fmt.key) + 1; seqs.set(fmt.key, n); return n; },
    save: () => setSetting('showcase_seq', Object.fromEntries(seqs)),
  };
}

/** An old empty row is retained as history but no longer counts as live coverage. */
function showcaseCoversActivePhase(t, now) {
  const room = TOURNAMENT_ROOMS.get(t.id);
  if (room?.winner) return false;
  if (room?.alivePlayers().length || showcaseHasHumans(t.id)) return true;
  const started = Date.parse(t.start_at);
  return Number.isFinite(started)
    && started >= now - SHOWCASE_RULES.coverageMaxAgeMinutes * 60_000;
}

/** Release closed in-memory rooms; tournament rows and evidence are history. */
function pruneShowcaseTournaments() {
  // A won demo room goes once its tables have closed (nobody is watching the result any more).
  for (const [id, room] of TOURNAMENT_ROOMS) {
    if (isShowcaseId(id) && room.winner && !room.flights.some((f) => LIVE_TABLES.has(f.id))) TOURNAMENT_ROOMS.delete(id);
  }
}

/**
 * One bot tournament every :00 and :30, rotating games, and always one running (planShowcase).
 * Runs on the tournament scheduler tick; each step is isolated so one bad event
 * cannot stop the others.
 */
function keepShowcaseTournaments(now = Date.now()) {
  const rows = db.prepare("SELECT * FROM tournaments WHERE id LIKE 'showcase-%' AND status IN ('registering','running')").all();
  const seq = showcaseSequence();
  const active = new Map(rows.map(t => [t.id, showcaseCoversActivePhase(t, now)]));
  const plan = planShowcase(rows, now, {
    nextSeq: seq.next, hasHumans: showcaseHasHumans, isActive: t => active.get(t.id),
  });
  const step = (label, fn) => { try { fn(); } catch (err) { console.error('showcase', label, err); } };
  for (const id of plan.start) step(`start ${id}`, () => startShowcaseTournament(rows.find((t) => t.id === id)));
  const insert = db.prepare(`INSERT INTO tournaments (id,name,game,buyin,fee,gtd,start_at,status,max_players,entrants,starting_stack,blind_speed,late_reg,format,mode)
    VALUES (@id,@name,@game,@buyin,@fee,@gtd,@start_at,@status,@max_players,@entrants,@starting_stack,@blind_speed,@late_reg,@format,@mode)`);
  if (plan.create.length) seq.save();
  for (const { row, startNow } of plan.create) {
    step(`create ${row.id}`, () => {
      insert.run(row);
      if (startNow) startShowcaseTournament(db.prepare('SELECT * FROM tournaments WHERE id=?').get(row.id));
    });
  }
  for (const id of plan.retire) step(`retire ${id}`, () => closeShowcaseTournament(id));
  // A running demo event that lost its bots before anyone finished (a restart without
  // a snapshot, an event opened by hand) gets its field back only while it is
  // still current coverage. Old empty rows remain untouched history.
  for (const t of rows) {
    if (t.status !== 'running' || plan.retire.includes(t.id) || !active.get(t.id)) continue;
    step(`reseed ${t.id}`, () => {
      const room = ensureTournamentRoom(t);
      if (seedShowcaseBots(room, t)) scheduleTournamentRoomSave(room);
    });
  }
  step('prune', () => pruneShowcaseTournaments());
}

/** Tell a registrant where their flight is (SSE; the client shows a "Go to table" toast). */
function notifyTournamentStarted(t, userId, tableId, index) {
  notifyUser(userId, { type: 'tournament_started', id: t.id, name: t.name, tableId, index });
}

/** Re-announce every running event where this player still has an untouched seat. */
function announceAwaySeats(userId) {
  for (const message of awaySeatAnnouncements(TOURNAMENT_ROOMS.values(), userId)) notifyUser(userId, message);
}

/** The Daily Leaderboard stake this hand earns points at, or null: only raked hands count. */
function leaderboardStakeFor(table, summary) {
  return (summary?.rake || 0) > 0 ? leaderboardStake(table) : null;
}

function rewardHandPlayed(table, summary) {
  const raked = (summary?.rake || 0) > 0;
  // Everyone dealt in, including Rush fast folders who already moved to another table.
  const participants = table.handParticipants();
  for (const p of participants) {
    if (p.isBot) continue;
    const points = raked && p.totalBet > 0 ? 1 : 0;
    const ocean = oceanPoints(table, p, summary?.rake, participants);
    const before = ocean ? db.prepare('SELECT ocean_points FROM users WHERE id = ?').get(p.id)?.ocean_points : 0;
    const gems = oceanGems(ocean, before);
    db.prepare('UPDATE users SET xp = xp + 1, vip_points = vip_points + ?, pm_played = pm_played + ?, ocean_points = ocean_points + ? WHERE id = ?').run(points, playMoneyBet(table, p), ocean, p.id);
    if (gems) addTransaction(p.id, 'ocean_gems', gems, 'Ocean Rewards', 'GEM');
    if (points) bumpMission(p.id, 'weekly-vip', points);
  }
  // Daily Leaderboard: the same raked, chips-in hands earn one point at this stake.
  const stake = leaderboardStakeFor(table, summary);
  if (!stake) return;
  const userIds = pointEarners(table);
  if (userIds.length) DAILY_LEADERBOARD.record({ stake, userIds });
}

/* ------------------------------------------------------------------ */
/* HTTP API                                                            */
/* ------------------------------------------------------------------ */

const productEvents = createProductEvents(db);
const botRowRetention = createBotRowRetention(db);
setInterval(() => {
  try { botRowRetention.prune(Date.now()); } catch (error) { console.error('bot row prune failed', error); }
}, BOT_HAND_PRUNE_EVERY_MS).unref();
const SHARED_SEATS = createSharedSeats({ db, json, requireAdmin, readBody });
setInterval(() => {
  try {
    SHARED_SEATS.check([...LIVE_TABLES].map(([id, { table }]) => ({ id, cashChips: !!table.cfg.chip_economy, players: table.occupiedSeats().filter((s) => !s.player.isBot).map((s) => s.player.id) })), wss.clients);
  } catch (error) { console.error('shared seat check failed', error); }
}, Number(process.env.GGPOKER_SHARED_SEATS_MS) || SHARED_SEATS_CHECK_MS).unref();

const demoAvailable = demoAvailability(checkPassword);

const server = http.createServer(async (req, res) => {
  const url = URL.parse(req.url, 'http://localhost');
  if (!url) return json(res, 400, { error: 'Invalid request URL' });
  const p = url.pathname;
  // Health probes and the refusals while starting say nothing about how a release behaves.
  if (p.startsWith('/api/') && !startupMaintenance()) res.once('finish', () => RELEASE_HEALTH.count(res.statusCode));

  try {
    // Public, read-only roadmap from the daily Hermes routine, served before the origin
    // guard so browsers can read it. Only this fixed filename is opened and it takes no
    // path input, so nothing else under /data becomes reachable.
    if (p === '/roadmap.json') {
      if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'Use GET for the public roadmap.' });
      try {
        const raw = fs.readFileSync(path.join(DATA_DIR, 'roadmap.json'), 'utf8');
        if (Buffer.byteLength(raw) > 262144) throw new Error('roadmap too large');
        res.writeHead(200, {
          ...SECURITY_HEADERS,
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'public, max-age=300',
          'access-control-allow-origin': '*',
        });
        return res.end(req.method === 'HEAD' ? undefined : raw);
      } catch {
        return json(res, 404, { error: 'Roadmap has not been published yet.' });
      }
    }
    if (!originAllowed(req)) return json(res, 403, { error: 'bad origin' });
    if (p.startsWith('/api/')) {
      const network = requestIp(req) && abuseClientKey(req); // Behind an unknown proxy everyone would look alike.
      const wait = network ? requestBudget.spend(network, () => userByToken(tokenFrom(req))?.id) : 0;
      if (wait) {
        res.setHeader('retry-after', String(wait));
        return json(res, 429, { error: 'Too many requests. Wait a few seconds.' });
      }
    }
    if (startupMaintenance() && req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('retry-after', String(Math.max(1, Math.ceil((STARTUP_READY_AT - Date.now()) / 1000))));
      return json(res, 503, { error: 'Server is starting; retry shortly.' });
    }
    if (await handleGitHubStarRoute(req, res, url)) return;
    if (p.startsWith('/api/admin') && !adminNetworkAllowed(req)) return json(res, 403, { error: 'Admin access is restricted' });
    // A support key is checked here for every admin address, not only where a route asks.
    if (p.startsWith('/api/admin') && operatorListener?.holderOf(req)?.owner === false && !requireAdmin(req, res)) return;
    // A body arrives when its sender chooses. Read it first, so that every handler below decides with the
    // authority held now: a role taken away in the meantime changes nothing. Restore reads its own upload.
    if (p.startsWith('/api/admin/') && p !== RESTORE_ROUTE && !['GET', 'HEAD'].includes(req.method)) {
      if (!requireAdmin(req, res)) return;
      ADMIN_BODIES.set(req, await readBody(req, undefined, { strict: true }));
    }
    if (p === CONFIRM_ROUTE) return await confirmAdminLogin(req, res, ADMIN_BODIES.get(req));
    if (p.startsWith('/api/admin/') && needsConfirmedLogin(req.method, p, ADMIN_BODIES.get(req), isColleague) && !isConfirmed(req)) {
      if (!requireAdmin(req, res)) return;
      req.resume(); // A restore upload that nobody reads would reset the connection before this answer arrives.
      return json(res, CONFIRM_REFUSAL.status, CONFIRM_REFUSAL.body);
    }
    if (p === '/api/admin/control') {
      if (!requireAdmin(req, res)) return;
      if (req.method !== 'GET') return json(res, 405, { error: 'method not allowed' });
      const check = url.searchParams.get('verify') === '1' ? await adminJournal.verify() : null;
      return json(res, 200, { history: { ...adminJournal.status(), check }, limits: issueLimits.summary() });
    }
    if (handleUndoRoute(req, res, url) || handleAdminFindRoute(req, res, url) || handleAdminTimelineRoute(req, res, url) || handleAdminVersionsRoute(req, res, url)) return;
    if (await handleCampaignRoute(req, res, url)) return;
    if (await approvals.handle(req, res, url) || await dailyClose.handle(req, res, url)
      || await sanctions.handle(req, res, url) || await fairPlay.handle(req, res, url)) return;
    if (await handleHostRoutes(req, res, url)) return;
    if (p === '/api/plugins/rake-lab') {
      if (req.method !== 'GET') return json(res, 405, { error: 'Use GET for the read-only Rake Lab preview.' });
      return json(res, 200, previewRake(url.searchParams));
    }
    if (p === '/api/tenant' && req.method === 'GET') {
      res.setHeader('Cache-Control', 'private, no-store');
      const attachManagementPlugins = (casino, viewerId) => {
        if (!casino?.active) return casino;
        try {
          const plugins = new Map((casino.plugins || []).map((plugin) => [plugin.id, plugin]));
          addManagementListings(plugins, casino.ownerId, { publicSite: true });
          if (String(casino.ownerId) === process.env.GAMINGO_CATALOG_ORGANIZER_ID && getSetting('gamingo_fun_installed_' + casino.ownerId, false) === true) {
            plugins.set('gamingo-fun', { id: 'gamingo-fun', name: 'Gamingo Slots', summary: 'Open Slots for free Play Money demos.', category: 'Play Money' });
          }
          return { ...casino, viewerCanPlay: viewerId !== null && organizerClubs.canEnter(casino.ownerId, viewerId), plugins: [...plugins.values()] };
        } catch { return casino; }
      };
      const viewerId = userByToken(tokenFrom(req))?.id ?? null;
      const requestedSlug = url.searchParams.get('slug');
      if (requestedSlug) {
        const casino = attachManagementPlugins(tenantSubdomains.resolveCasinoBySlug(requestedSlug, { viewerId }), viewerId);
        const normalized = String(requestedSlug).trim().toLowerCase();
        return json(res, 200, {
          kind: 'casino',
          baseDomain: tenantSubdomains.baseDomain,
          subdomain: casino?.slug || normalized || null,
          ...(casino?.redirectedFrom ? { redirectedFrom: casino.redirectedFrom } : {}),
          casino: casino || null,
        });
      }
      const parsed = parseTenantHost(req.headers.host, tenantSubdomains.baseDomain);
      if (parsed.kind === 'casino' && parsed.subdomain) {
        const casino = attachManagementPlugins(tenantSubdomains.resolveCasinoBySlug(parsed.subdomain, { viewerId }), viewerId);
        return json(res, 200, {
          kind: 'casino',
          baseDomain: parsed.baseDomain,
          subdomain: casino?.slug || parsed.subdomain,
          ...(casino?.redirectedFrom ? { redirectedFrom: casino.redirectedFrom } : {}),
          casino: casino || null,
        });
      }
      return json(res, 200, {
        kind: parsed.kind === 'creator' ? 'creator' : 'hub',
        baseDomain: parsed.baseDomain,
        subdomain: parsed.subdomain,
        creatorStudioUrl: `https://creator.${parsed.baseDomain}`,
      });
    }
    if (p === '/api/creators' && req.method === 'GET') {
      const studioUrl = `https://creator.${tenantSubdomains.baseDomain}`;
      const offset = Math.max(0, Number(url.searchParams.get('offset') || 0));
      const creators = tenantSubdomains.listCreators({ limit: Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 50))), offset });
      const published = db.prepare("SELECT 1 FROM marketplace_products WHERE id = ? AND status = 'available'");
      return json(res, 200, { creators: withFirstPartyCreator({ creators, offset, isPublished: (id) => !!published.get(id), studioRoot: studioUrl }), studioUrl });
    }
    if (p === '/api/organizers' && req.method === 'GET') {
      return json(res, 200, organizerClubs.directory({search:url.searchParams.get('search') || '', rank:url.searchParams.get('sort') !== 'newest', offset:Number(url.searchParams.get('offset') || 0), limit:Number(url.searchParams.get('limit') || 20)}));
    }
    if (p.startsWith('/api/organizers/')) {
      const library = p.match(/^\/api\/organizers\/(\d+)\/library$/);
      if (req.method === 'GET' && (library || p === '/api/organizers/me/plugin-orders')) {
        res.setHeader('Cache-Control','private, no-store');
        const actor = requireUser(req,res); if (!actor) return;
        if (publicUser(actor).is_guest) return json(res,403,{error:'Sign in with a club account.'});
        if (!library) return json(res,200,{orders:clubOrders(db,actor.id)});
        const owner=Number(library[1]);
        if (!organizerClubs.canEnter(owner,actor.id)) return json(res,403,{error:'Club membership required.'});
        const plugins = new Map(clubLibrary(db,owner).map(plugin => [plugin.id,plugin]));
        if (actor.id === owner) {
          for (const product of tenantSubdomains.marketPlugins(owner)) {
            const plugin = plugins.get(product.id);
            if (plugin) plugin.visible = Boolean(product.visible);
          }
        }
        addManagementListings(plugins, owner, { ownerView: actor.id === owner });
        if (String(owner) === process.env.GAMINGO_CATALOG_ORGANIZER_ID && process.env.GAMINGO_FUN_JURISDICTION && gamingo.readiness(owner).organizer_membership_active
          && (getSetting('gamingo_fun_installed_'+owner,false) === true || getSetting('gamingo_platform_demo_'+owner, process.env.GAMINGO_PLATFORM_DEMO_OWNER === process.env.GAMINGO_CATALOG_ORGANIZER_ID) === true))
          plugins.set('gamingo-fun',{id:'gamingo-fun',name:'Gamingo Slots',summary:'Open Slots for free Play Money demos.',category:'Play Money'});
        return json(res,200,{plugins:[...plugins.values()]});
      }
      const clubTiersMatch = p.match(/^\/api\/organizers\/(\d+)\/tiers$/);
      if (clubTiersMatch) {
        if (req.method !== 'GET') return json(res, 405, { error: 'Method not allowed.' });
        return json(res, 200, { tiers: clubSubscriptions.listTiers(Number(clubTiersMatch[1])) });
      }
      const match = p.match(/^\/api\/organizers\/(\d+)(?:\/(knock|leave|entry|vote|free-week))?$/);
      if (match && !match[2] && req.method === 'GET') {
        const viewerUser = userByToken(tokenFrom(req)), viewer = viewerUser?.id;
        const club = organizerClubs.profile(Number(match[1]), viewer);
        const membershipLink = process.env.DANGG_FREE_CLUB_USDT_LINK || '';
        const publisherApproved = !!db.prepare("SELECT 1 FROM marketplace_publishers WHERE id=? AND status='approved'").get(process.env.DANGG_CLUB_ENTRY_PUBLISHER_ID || '');
        const eligible = viewerUser && !viewerUser.banned && !publicUser(viewerUser).is_guest && viewer !== club.ownerId && !['approved','rejected'].includes(club.membershipStatus);
        club.verifiedMembershipAvailable = permitsVerifiedEntry(club.ownerId) && !!eligible && publisherApproved && club.entryFeeCents === 0 && clubProfileSaved(club.ownerId) && await clubProvider.linkSupports(membershipLink,100);
        club.paidEntryAvailable = !!eligible && publisherApproved && club.entryFeeCents > 0 && clubProfileSaved(club.ownerId)
          && !!await paidClubEntry(club.entryFeeCents, club.ownerId);
        if (viewer && organizerClubs.canEnter(club.ownerId,viewer)) club.tables = db.prepare('SELECT id,name,game,seats FROM tables WHERE private=1 AND play_money=0 AND enabled=1 AND owner_id=?').all(club.ownerId);
        return json(res,200,club);
      }
      const actor = requireUser(req, res); if (!actor) return;
      if (publicUser(actor).is_guest) return json(res, 403, {error:'Sign in to manage club membership.'});
      if (p === '/api/organizers/me/requests' && req.method === 'GET') return json(res,200,{requests:organizerClubs.members({organizerId:actor.id,actorId:actor.id}),pending:organizerClubs.pendingCount({organizerId:actor.id,actorId:actor.id})});
      if (req.method !== 'POST') return json(res,405,{error:'Method not allowed.'});
      const body = await readBody(req);
      if (p === '/api/organizers/me/profile') return json(res,200,organizerClubs.updateProfile({ownerId:actor.id,actorId:actor.id,name:body.name,description:body.description,entryFeeCents:body.entryFeeCents,freeWeekEnabled:body.freeWeekEnabled}));
      if (p === '/api/organizers/me/public-plugin') {
        const { productId, visible } = body;
        if (usageBilling && managementPolicy.account(actor.id).access.some(a => a.product_id === productId && a.active)) {
          if (typeof visible !== 'boolean') return json(res,400,{error:'Invalid plugin selection.'});
          setSetting(managementListingKey(actor.id, productId), visible);
          return json(res,200,{visible});
        }
        return json(res,200,tenantSubdomains.setPluginVisibility(actor.id,productId,visible));
      }
      if (p === '/api/organizers/me/slug') return json(res,200,tenantSubdomains.setClubSlug({ownerId:actor.id,actorId:actor.id,slug:body.slug}));
      if (p === '/api/organizers/me/chip-unit') return json(res,200,organizerClubs.setChipUnit({ownerId:actor.id,actorId:actor.id,chipUnit:body.chipUnit,chipUnitNote:body.chipUnitNote}));
      if (p === '/api/organizers/me/tiers') return json(res,200,{tier:clubSubscriptions.upsertTier({...body,organizerId:actor.id,actorId:actor.id})});
      const reply = p.match(/^\/api\/organizers\/me\/requests\/(\d+)\/respond$/);
      if (reply) return json(res,200,organizerClubs.respond({organizerId:actor.id,actorId:actor.id,userId:Number(reply[1]),decision:({approved:'approve',rejected:'reject'})[body.decision],reviewedAt:body.reviewedAt}));
      if (match?.[2] === 'vote') return json(res,200,organizerClubs.vote({organizerId:Number(match[1]),userId:actor.id,stars:body.stars}));
      if (match?.[2] === 'knock') return json(res,200,organizerClubs.requestJoin({organizerId:Number(match[1]),userId:actor.id,message:body.message}));
      if (match?.[2] === 'free-week') return json(res,200,organizerClubs.startFreeWeek({organizerId:Number(match[1]),userId:actor.id}));
      if (match?.[2] === 'leave') return json(res,200,organizerClubs.leave({organizerId:Number(match[1]),userId:actor.id}));
      if (match?.[2] === 'entry') {
        if (!paidEntryEnabled && (!permitsVerifiedEntry(Number(match[1])) ||
          body.membership !== 'verified' || body.tierId !== undefined)) refusePaidClubEntry();
        if (clubVerificationLimiter.isBlocked(actor.id)) return json(res,429,{error:'Try again shortly.'});
        clubVerificationLimiter.record(actor.id);
        const organizerId = Number(match[1]), club = organizerClubs.profile(organizerId,actor.id);
        // A player on the free week can pay before it ends, so nothing interrupts their membership.
        if (organizerId === actor.id || club.membershipStatus === 'approved') return json(res,409,{error:'You already have access.'});
        if (!clubProfileSaved(organizerId)) return json(res,409,{error:'The organizer must configure this club first.'});
        const freeClubMembership = club.entryFeeCents === 0 && body.membership === 'verified';
        if (club.entryFeeCents === 0 && !freeClubMembership) return json(res,409,{error:'Free clubs use a request to join unless verified membership is explicitly selected.'});
        const quotedFeeCents = freeClubMembership ? 100 : club.entryFeeCents;
        const checkoutCents = body.checkoutCents === undefined ? quotedFeeCents : body.checkoutCents;
        const exchange = checkoutCents !== quotedFeeCents;
        if (exchange && (!freeClubMembership || !validExchangeTotal(checkoutCents))) return json(res,400,{error:'Choose a net amount from 2 to 10 whole USDC.'});
        const paid = freeClubMembership ? null : await paidClubEntry(quotedFeeCents, organizerId);
        let link = freeClubMembership ? process.env.DANGG_FREE_CLUB_USDT_LINK : paid?.link;
        const configured = freeClubMembership ? await clubProvider.linkSupports(link,100) : !!paid;
        if (!configured) return json(res,503,{error:freeClubMembership?'Verified 1 USDC membership is not available for this club.':'Paid club entry is not configured for this price.'});
        if (exchange || paid?.automatic) {
          if (club.membershipStatus === 'rejected') return json(res,403,{error:'Membership declined.'});
          clubLedger(); // Require an approved publisher before creating a merchant link.
          link = await clubProvider.linkForFee(db, checkoutCents, exchange, organizerId);
        }
        const order = clubLedger().create({organizerId,userId:actor.id,quotedFeeCents,checkoutCents,paymentLinkId:link,idempotencyKey:clubOrderKey(),freeClubMembership,...(freeClubMembership?{expectedNetwork:CHECKOUT_NETWORK,expectedToken:CHECKOUT_TOKEN}:{})});
        return json(res,200,{paymentReady:true,order:{id:order.id,status:order.status,amountCents:order.feeCents,checkoutCents:order.checkoutCents,expiresAt:order.expiresAt,checkoutUrl:clubEntryCheckoutUrl(order)}});
      }
      return json(res,404,{error:'Club route not found.'});
    }
    if (p === '/api/club-entry/coupons') {
      const actor = requireUser(req,res); if (!actor) return;
      if (publicUser(actor).is_guest) return json(res,403,{error:'Sign in to use coupons.'});
      res.setHeader('Cache-Control','private, no-store');
      if (req.method === 'GET') {
        if (!clubMerchant || !process.env.DANGG_CLUB_ENTRY_PUBLISHER_ID) return json(res,200,{coupons:[]});
        return json(res,200,{coupons:clubLedger().coupons(actor.id),walletEnabled:organizerBilling.mode === 'enforce'});
      }
      if (req.method !== 'POST') return json(res,405,{error:'Method not allowed.'});
      if (clubVerificationLimiter.isBlocked(actor.id)) return json(res,429,{error:'Try again shortly.'});
      clubVerificationLimiter.record(actor.id);
      const body = await readBody(req);
      if (!body || typeof body !== 'object') return json(res,400,{error:'Invalid coupon request.'});
      if (body.organizerId === null && body.target !== 'wallet' && !organizerBilling.membershipActive(actor.id,'organizer'))
        return json(res,403,{error:'Active Organizer membership required for service fees.'});
      return json(res,200,{coupons:clubLedger().redeem(actor.id,body)});
    }
    const clubReceipt = p.match(/^\/api\/club-entry\/orders\/([a-f0-9-]{36})$/);
    if (clubReceipt && req.method === 'GET') {
      const actor = requireUser(req, res); if (!actor) return;
      res.setHeader('Cache-Control', 'private, no-store');
      const order = clubLedger().get(clubReceipt[1], actor.id);
      const coupon = db.prepare('SELECT issued_cents,code FROM club_coupons WHERE source_order=? AND user_id=?').get(order.id, actor.id);
      return json(res, 200, { order: {
        id: order.id, status: ['pending','expired'].includes(order.status) && hasOpenClubPaymentReview(db, order.id) ? 'payment_review' : order.status, amountCents: order.feeCents,
        organizerId: order.organizerId, couponCode: coupon?.code, couponCents: coupon?.issued_cents ?? 0, checkoutUrl: null,
      } });
    }
    const verifyEntry = p.match(/^\/api\/club-entry\/orders\/([a-f0-9-]{36})\/verify$/);
    if (verifyEntry && req.method==='POST') {
      const actor=requireUser(req,res); if (!actor) return;
      if (clubVerificationLimiter.isBlocked(actor.id)) return json(res,429,{error:'Try again shortly.'});
      clubVerificationLimiter.record(actor.id);
      const ledger=clubLedger(), order=ledger.get(verifyEntry[1],actor.id);
      if (!await clubProvider.ready()) return json(res,503,{error:'Payment verification unavailable.'});
      const body=await readBody(req);
      const receipt=verifyClubEntryPayment(order,await clubProvider.payment(body.paymentId),{clubCoupons:true});
      const settled=ledger.settle(receipt);
      if (settled.order.status!=='settled') return json(res,409,{error:'Payment received; refund review required.'});
      if (settled.order.refunded) return json(res,409,{error:'This payment was refunded.'});
      return json(res,200,{order:{id:order.id,status:'settled',amountCents:order.feeCents,checkoutUrl:null},membership:{status:'approved'}});
    }
    if (await handleNervixPayConnectionRoute(req, res, url)) return;
    if (await handleDiamondRoute(req, res, url)) return;
    if (await handleOrganizerSessionCreditRoute(req, res, url)) return;
    if (await handleOrganizerFundingRoute(req, res, url)) return;
    if (await handleOrganizerChipRoute(req, res, url)) return;
    if (await handleSqueeze3dRoute(req, res, url)) return;
    if (await handleOrganizerBillingRoute(req, res, url)) return;
    if (await handleManagementRoute(req, res, url)) return;
    if (await handleGamingoRoute(req, res, url)) return;
    if (await handleContributorRoute(req, res, url)) return;
    if (p === '/api/marketplace/ecosystem') {
      if (req.method !== 'GET') return json(res, 405, { error: 'Method not allowed.' });
      return json(res, 200, ecosystemSnapshot({ commerce: marketplaceCommerce, hiddenProducts }));
    }
    if (p === '/api/marketplace/checkout') {
      if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed.' });
      const actor = requireUser(req, res); if (!actor) return;
      const body = await readBody(req);
      if (publicUser(actor).is_guest) return json(res,403,{error:'Sign in to purchase a license.'});
      const checkout = await marketplaceAutomation.createOrderCheckout({
        expectedPriceCents: body.expectedPriceCents,
        buyerUserId: actor.id,
        productId: body.productId,
        idempotencyKey: body.idempotencyKey,
        network: body.network,
        token: body.token,
      });
      return json(res, 200, checkout);
    }
    if (p === '/api/webhooks/nervixpay/marketplace') {
      if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed.' });
      const rawBody = await readRawBody(req);
      const timestamp = req.headers['x-nervixpay-timestamp'] || req.headers['x-webhook-timestamp'] || '';
      const signature = req.headers['x-nervixpay-signature'] || req.headers['x-webhook-signature'] || '';
      return json(res, 200, marketplaceAutomation.handleSignedWebhook({ rawBody, timestamp: String(timestamp), signature: String(signature) }));
    }
    if (p === '/api/plugins/slots') {
      if (req.method !== 'GET') return json(res, 405, { error: 'Method not allowed.' });
      return json(res, 200, { plugins: listSlotPlugins() });
    }
    const slotSpinMatch = p.match(/^\/api\/plugins\/slots\/([a-z0-9-]+)\/spin$/);
    if (slotSpinMatch) {
      if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed.' });
      const actor = requireUser(req, res); if (!actor) return;
      const manifest = getSlotPlugin(slotSpinMatch[1]);
      if (!manifest) return json(res, 404, { error: 'Slot plugin not found.' });
      const body = await readBody(req);
      const bet = Math.round(Number(body.bet));
      const gate = checkCasinoGameAllowed(getSetting, 'slots', bet, { pluginSlug: slotSpinMatch[1] });
      if (!gate.ok) return json(res, gate.status, { error: gate.error });
      const fresh = db.prepare('SELECT balance FROM users WHERE id=?').get(actor.id);
      if (!fresh || fresh.balance < bet) return json(res, 400, { error: 'Insufficient Play Money balance.' });
      const outcome = spinSlotPlugin(manifest, { bet });
      db.exec('BEGIN IMMEDIATE');
      try {
        const cur = db.prepare('SELECT balance FROM users WHERE id=?').get(actor.id);
        if (!cur || cur.balance < outcome.bet) { db.exec('ROLLBACK'); return json(res, 400, { error: 'Insufficient Play Money balance.' }); }
        const nextBalance = addTransaction(actor.id, 'slots', outcome.net, slotMemo(manifest.name ?? slotSpinMatch[1], outcome.net));
        db.exec('COMMIT');
        return json(res, 200, { ...outcome, balance: nextBalance, play_money: true });
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    }
    if (p === '/api/world/status') {
      if (req.method !== 'GET') return json(res, 405, { error: 'Method not allowed.' });
      const actor = userByToken(tokenFrom(req));
      return json(res, 200, worldBridge.status(actor?.id || null));
    }
    if (p === '/api/world/claim') {
      if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed.' });
      const actor = requireUser(req, res); if (!actor) return;
      const body = await readBody(req);
      return json(res, 200, worldBridge.createClaim({ userId: actor.id, kind: body.kind, sourceId: body.sourceId }));
    }
    const worldViewMatch = p.match(/^\/api\/world\/claim\/([a-f0-9-]{36})\/view$/);
    if (worldViewMatch) {
      if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed.' });
      const actor = requireUser(req, res); if (!actor) return;
      return json(res, 200, worldBridge.markViewed({ userId: actor.id, claimId: worldViewMatch[1] }));
    }
    if (await handleMarketplaceRoute(req, res, url)) return;

    if (p === '/healthz') {
      return json(res, 200, { ...buildHealthSummary({
        versionInfo: appVersionInfo(),
        wss,
        liveTables: LIVE_TABLES,
        tournamentRooms: TOURNAMENT_ROOMS,
        db,
        dbPath: path.join(DATA_DIR, 'ggpoker.db'),
      }), startupReadyAt: new Date(STARTUP_READY_AT).toISOString(), maintenance: startupMaintenance(), startupAwaitingRelease: startupAwaitingRelease() });
    }

    // ---------- auth ----------
    if (await accountEmailRoutes.handle(req, res, p)) return;
    if (p === '/api/auth/login' && req.method === 'POST') {
      const { login, password } = (await readBody(req, AUTH_BODY_MAX_BYTES)) ?? {};
      return await passwordTurn(async () => {
        const wellFormed = typeof login === 'string' && typeof password === 'string';
        const loginName = wellFormed ? login.trim() : '';
        const loginKey = loginName.toLowerCase();
        const clientKey = abuseClientKey(req);
        if (clientKey && loginIpLimiter.isBlocked(clientKey)) {
          return json(res, 429, { error: 'Too many failed sign-in attempts from your network. Try again in 15 minutes.' });
        }
        // Validate the fields before any account lookup or per-account limit.
        if (!wellFormed || loginName.length > LOGIN_NAME_MAX_LENGTH) {
          if (clientKey) loginIpLimiter.record(clientKey);
          return json(res, 400, { error: 'Invalid account ID or password' });
        }
        // Exact account ID wins over a nickname match so a look-alike nickname cannot shadow an account.
        const user = db.prepare('SELECT * FROM users WHERE lower(login) = ? AND deleted_at IS NULL').get(loginKey)
          || db.prepare('SELECT * FROM users WHERE lower(nick) = ? AND deleted_at IS NULL').get(loginKey);
        // An account has one allowance, whichever of its names is used.
        const accountKey = user?.login.toLowerCase() ?? loginKey, attemptKey = `${accountKey}\n${clientKey ?? ''}`;
        if (loginLimiter.isBlocked(attemptKey) || loginAccountLimiter.isBlocked(accountKey)) return json(res, 429, { error: 'Too many failed attempts. Try again in a few minutes.' });
        if (!user || !await checkPasswordAsync(password, user.password)) {
          loginLimiter.record(attemptKey);
          loginAccountLimiter.record(accountKey);
          // Never reset on success: one valid account must not wipe the IP's failure count.
          if (clientKey) loginIpLimiter.record(clientKey);
          return json(res, 400, { error: 'Invalid account ID or password' });
        }
        loginLimiter.reset(attemptKey);
        // Judge the account as it is now: it may have been locked or deleted during the check.
        const current = db.prepare('SELECT * FROM users WHERE id = ? AND deleted_at IS NULL').get(user.id);
        if (!current) return json(res, 400, { error: 'Invalid account ID or password' });
        if (current.banned) return json(res, 403, sanctions.lockedAnswer(current));
        db.prepare('UPDATE users SET last_login = datetime(\'now\') WHERE id = ?').run(user.id);
        const token = newSession(user.id, req.headers['user-agent'] || '', closeSessionConnections);
        if (current.is_admin) recentLogins.confirm(token);
        setAuthSessionCookie(req, res, token);
        return json(res, 200, { token, user: { ...signedInUser(current), activeTableId: activeTableForLogin(current.id) } });
      }, abuseClientKey(req));
    }

    if (p === '/api/auth/recover' && req.method === 'POST') {
      const { login, code, password } = (await readBody(req, AUTH_BODY_MAX_BYTES)) ?? {};
      return await passwordTurn(async () => {
        const clientKey = abuseClientKey(req);
        if (clientKey && loginIpLimiter.isBlocked(clientKey)) {
          return json(res, 429, { error: 'Too many failed attempts from your network. Try again in 15 minutes.' });
        }
        if (typeof password !== 'string' || password.length < accountRecovery.minPasswordLength) return json(res, 400, { error: 'Password must be at least 6 characters' });
        const refuse = () => {
          if (clientKey) loginIpLimiter.record(clientKey);
          return json(res, 400, { error: accountRecovery.wrong });
        };
        if (!accountRecovery.find(login, code)) return refuse();
        const hashed = await hashPasswordAsync(password);
        // The code may have been replaced, or the account locked, while the password was hashed.
        const user = accountRecovery.find(login, code);
        if (!user) return refuse();
        accountEmail.forget(user.id); // An intruder may have confirmed an address of their own.
        return openRecoveredSession(req, res, user, hashed, 'password_recovered');
      }, abuseClientKey(req));
    }

    if (p === '/api/auth/register' && req.method === 'POST') {
      const clientKey = abuseClientKey(req);
      const tooManyAccounts = () => json(res, 429, { error: 'Too many new accounts from your network. Try again in an hour.' });
      // A guest who signs up keeps their own account: it already counted against the allowance.
      const guestToken = tokenFrom(req);
      const currentGuest = () => { const u = userByToken(guestToken); return u && !u.banned && guestLogin.test(u.login) ? u : null; };
      if (clientKey && !currentGuest() && registerLimiter.isBlocked(clientKey)) return tooManyAccounts();
      const body = await readBody(req, AUTH_BODY_MAX_BYTES);
      return await passwordTurn(async () => {
        const guest = body.keepGuest === true ? currentGuest() : null;
        // Check again in this request's turn: concurrent requests from one IP all passed the first
        // check while their bodies were read, and no other account is created before record().
        if (clientKey && !guest && registerLimiter.isBlocked(clientKey)) return tooManyAccounts();
        const login = String(body.login || '').trim();
        const nick = cleanNick(body.nick || login);
        if (!/^[A-Za-z0-9_.\-]{3,24}$/.test(login)) return json(res, 400, { error: 'Account ID must be 3-24 letters, digits, dots, dashes or underscores' });
        if (!nick) return json(res, 400, { error: 'Nickname must be 2-20 letters, digits, spaces, dots, dashes or underscores' });
        if (String(body.password || '').length < 6) return json(res, 400, { error: 'Password must be at least 6 characters' });
        if (/^guest_[0-9a-f]{8}-[0-9a-f]{3}$/.test(login)) return json(res, 400, { error: 'That account ID is reserved for guest sessions.' });
        const taken = () => (identityTaken(login, guest?.id) || identityTaken(nick, guest?.id)) && (json(res, 400, { error: 'That account ID or nickname is already taken' }), true);
        if (taken()) return;
        const hashed = await hashPasswordAsync(String(body.password));
        if (taken()) return; // A rename may have taken the name during the hash.
        const email = String(body.email || '').slice(0, 120);
        if (guest) {
          // Judge the guest as it is now: it may have been locked, signed out or upgraded during the hash.
          const user = currentGuest() && upgradeGuestAccount(guest, { login, nick, hashed, email });
          if (!user) return json(res, 409, { error: 'Your guest session has ended. Reload the page and try again.' });
          productEvents.record('account_created', { userId: user.id, properties: { source: 'guest' } });
          setAuthSessionCookie(req, res, guestToken);
          // Same session: a seat, a running hand and open connections carry on.
          return json(res, 200, { token: guestToken, user: publicUser(user), keptGuest: true });
        }
        const { user, token } = createAccountWithSession(login, nick, hashed, email, req.headers['user-agent']);
        productEvents.record('account_created', { userId: user.id, properties: { source: 'api' } });
        accountEmailRoutes.welcome(user, clientKey);
        // Count only accounts actually created, so typos in the form do not use up the allowance.
        if (clientKey) registerLimiter.record(clientKey);
        setAuthSessionCookie(req, res, token);
        return json(res, 200, { token, user: publicUser(user) });
      }, abuseClientKey(req));
    }

    // Play as guest: a throwaway play-money account so a guest can sit, spin and register
    // like everyone else. It shares the per-network account allowance with registration.
    if (p === '/api/auth/guest' && req.method === 'POST') {
      const clientKey = abuseClientKey(req);
      return await passwordTurn(async () => {
        if (clientKey && registerLimiter.isBlocked(clientKey)) {
          return json(res, 429, { error: 'Too many new accounts from your network. Try again in an hour.' });
        }
        const hashed = await hashPasswordAsync(randomUUID()); // Nobody signs in with it.
        const nick = freeGuestNick();
        if (!nick) return json(res, 503, { error: 'Guest seats are busy right now. Try again in a moment.' });
        if (clientKey) registerLimiter.record(clientKey);
        const { user, token } = createAccountWithSession(`guest_${randomUUID().slice(0, 12)}`, nick, hashed, '', req.headers['user-agent']);
        productEvents.record('guest_joined', { userId: user.id, properties: { source: 'api' } });
        setAuthSessionCookie(req, res, token);
        return json(res, 200, { token, user: publicUser(user) });
      }, abuseClientKey(req));
    }

    if (p === '/api/auth/logout' && req.method === 'POST') {
      const headerTok = tokenFrom(req, { allowCookie: false });
      const cookieTok = requestCookieToken(req);
      for (const t of new Set([headerTok, cookieTok].filter(Boolean))) {
        revokeSessions('token = ?', sessionHash(t));
      }
      clearAuthSessionCookies(req, res);
      return json(res, 200, { ok: true });
    }

    if (p === '/api/auth/session' && req.method === 'GET') {
      res.setHeader('Cache-Control', 'private, no-store');
      const reqToken = tokenFrom(req);
      const cookieTok = requestCookieToken(req);
      const u = userByToken(reqToken);
      if (!u || u.banned) {
        if (cookieTok) clearAuthSessionCookies(req, res);
        return json(res, 200, { authenticated: false, user: null, settings: {} });
      }
      PRESENCE.touch(u.id);
      if (reqToken && cookieTok !== reqToken) {
        setAuthSessionCookie(req, res, reqToken);
      }
      const us = db.prepare('SELECT json FROM user_settings WHERE user_id = ?').get(u.id);
      return json(res, 200, {
        authenticated: true,
        user: signedInUser(u),
        settings: us ? JSON.parse(us.json) : {},
      });
    }

    if (p === '/api/sunday-crown/upcoming' && req.method === 'GET') {
      const viewer = userByToken(tokenFrom(req));
      const entered = viewer ? db.prepare('SELECT 1 FROM tourney_regs WHERE tournament_id=? AND user_id=?') : null;
      const editions = upcomingSundayCrowns(db).map(({ club, ...edition }) => ({
        ...edition, registered: Boolean(entered?.get(edition.id, viewer.id)),
        club: { ...club, url: `https://${club.slug}.${tenantSubdomains.baseDomain}` },
      }));
      // The shared sign-in can change in another tab, so say whose registrations these are.
      return json(res, 200, { editions, viewerId: viewer?.id ?? null });
    }

    if (p === '/api/beat-bots' && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      if (!req.headers['content-type']?.startsWith('application/json')) return json(res,415,{error:'JSON required'});
      const result = await academy.handle(u.id, abuseClientKey(req), await readBody(req,2048));
      return json(res,result.error ? 400 : 200,result);
    }

    // ---------- me ----------
    if (p === '/api/me/crown' && req.method === 'GET') {
      const u = requireUser(req, res); if (!u) return;
      const certificates = crownCertificates(db,u.id);
      return json(res,200,{wins:certificates.length,certificates});
    }
    if (p === '/api/me') {
      const reqToken = tokenFrom(req);
      const u = requireUser(req, res); if (!u) return;
      if (reqToken && requestCookieToken(req) !== reqToken) setAuthSessionCookie(req, res, reqToken);
      const us = db.prepare('SELECT json FROM user_settings WHERE user_id = ?').get(u.id);
      return json(res, 200, { user: signedInUser(u), settings: us ? JSON.parse(us.json) : {} });
    }

    // The player's own typed tickets; expired ones are written off first.
    if (p === '/api/me/tickets' && req.method === 'GET') {
      const u = requireUser(req, res); if (!u) return;
      expireTickets(db, u.id);
      return json(res, 200, { tickets: listTickets(db, u.id) });
    }

    if (p === '/api/me/settings' && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const body = await readBody(req);
      const serialized = JSON.stringify(body || {});
      if (serialized.length > 64 * 1024) return json(res, 413, { error: 'Settings too large' });
      db.prepare(`INSERT INTO user_settings (user_id,json) VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET json=excluded.json`)
        .run(u.id, serialized);
      return json(res, 200, { ok: true });
    }

    if (p === '/api/me/avatar' && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const body = await readBody(req);
      try {
        // Preset portraits shipped with the client are stored as paths, not blobs.
        const preset = /^\/assets\/avatars\/(?:gg-\d{2}\.jpg|dg-\d{2}\.webp)$/.test(String(body.avatar || ''));
        if (preset) {
          db.prepare('UPDATE users SET avatar = ? WHERE id = ?').run(String(body.avatar), u.id);
          return json(res, 200, { ok: true, preset: true });
        }
        const avatar = normalizeAvatar(body.avatar);
        db.prepare('UPDATE users SET avatar = ? WHERE id = ?').run(avatar ? avatar.dataUrl : '', u.id);
        return json(res, 200, { ok: true, hash: avatar ? avatar.hash : null });
      } catch (err) {
        return json(res, err.status || 400, { error: err.message });
      }
    }

    if (p === '/api/me/nick' && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const body = await readBody(req);
      const nick = cleanNick(body.nick);
      if (!nick) return json(res, 400, { error: 'Nickname must be 2-20 letters, digits, spaces, dots, dashes or underscores' });
      if (identityTaken(nick, u.id)) return json(res, 400, { error: 'That nickname is already taken' });
      db.prepare('UPDATE users SET nick = ? WHERE id = ?').run(nick, u.id);
      return json(res, 200, { ok: true, nick });
    }

    // ---------- wait lists (waitlist-http.js) ----------
    if (handleWaitlistRoute(req, res, p)) return;

    // ---------- lobby ----------
    if (p === '/api/version') {
      res.setHeader('cache-control', 'no-store');
      return json(res, 200, appVersionInfo());
    }

    // Every open page asks for these few figures all the time; the table list is for the lobby itself.
    if (p === '/api/lobby/summary' && req.method === 'GET') {
      const u = userByToken(tokenFrom(req));
      if (u) PRESENCE.touch(u.id);
      return json(res, 200, sharedLobbySummary());
    }

    if (p === '/api/lobby') {
      const u = userByToken(tokenFrom(req));
      if (u) PRESENCE.touch(u.id);
      const lobby = u && hasOwnLobby(u.id) ? JSON.stringify(lobbyFor(u.id)) : sharedLobby();
      const own = JSON.stringify({ user: publicUser(u), missions: lobbyMissions(u) });
      return await jsonLarge(res, 200, `${lobby.slice(0, -1)},${own.slice(1)}`);
    }

    if (p === '/api/tv') {
      res.setHeader('cache-control', 'no-store');
      return json(res, 200, { tables: tvTables() });
    }

    if (p === '/api/tables') {
      return json(res, 200, { tables: lobbyTables() });
    }

    if (p === '/api/tables/host' && req.method === 'GET') {
      const u = requireUser(req, res); if (!u) return;
      const rows = db.prepare('SELECT id,name,game,sb,bb,min_buyin,max_buyin,seats,bomb_pot,play_money,chip_economy,owner_id FROM tables WHERE owner_id = ? AND private = 1 AND enabled = 1 ORDER BY rowid DESC').all(u.id);
      return json(res, 200, { tables: rows.map((row) => {
        const table = LIVE_TABLES.get(row.id)?.table;
        const fundedSeats = table ? table.occupiedSeats().map(({ player }) => ({
          userId: player.id, nick: player.nick, stack: player.stack, isBot: !!player.isBot, inHand: !!player.inHand,
        })) : [];
        return { ...row, play_money: Number(row.play_money), fundedSeats };
      }) });
    }

    if (p.startsWith('/api/tables/host/') && p.endsWith('/cleanup') && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const id = decodeURIComponent(p.slice('/api/tables/host/'.length, -'/cleanup'.length));
      const t = db.prepare('SELECT * FROM tables WHERE id = ? AND owner_id = ? AND private = 1').get(id, u.id);
      if (!t) return json(res, 404, { error: 'not found' });
      // The persisted economy is authoritative even when the table is not currently live.
      if (Number(t.play_money) !== 1 || Number(t.chip_economy) !== 0 || t.game === 'spingold') return json(res, 409, { error: 'Guided cleanup is only available for free Play Money cash-table tests. Paid and Spin tables keep their normal settlement controls.' });
      const live = LIVE_TABLES.get(id);
      if (!live) return json(res, 200, { ok: true, seatsResolved: 0, chipsReturned: 0, practiceChipsRemoved: 0 });
      if (live.table.tournament || live.table.spin) return json(res, 409, { error: 'Tournament and Spin seats must use their normal event settlement controls.' });
      // stand() folds a player. Complete every safety check before touching any seat.
      if (live.table.handInProgress()) return json(res, 409, { error: 'A hand is in progress. Let it finish before resolving this free test.' });
      const seats = live.table.occupiedSeats().map(({ player }) => ({ userId: player.id, stack: player.stack, isBot: !!player.isBot }));
      const otherHumans = seats.filter((seat) => !seat.isBot && seat.userId !== u.id);
      if (otherHumans.length) return json(res, 409, { error: `${otherHumans.length} other player${otherHumans.length === 1 ? '' : 's'} must leave and cash out their own Play Money before the organizer can finish cleanup.` });
      let chipsReturned = 0, practiceChipsRemoved = 0;
      for (const seat of seats.filter((candidate) => !candidate.isBot)) {
        const before = db.prepare('SELECT balance FROM users WHERE id=?').get(seat.userId)?.balance || 0;
        cashOutSeat(live.table, seat.userId, `Organizer ended free test ${live.table.cfg.name}`, { tableClosing: true });
        const after = db.prepare('SELECT balance FROM users WHERE id=?').get(seat.userId)?.balance || 0;
        chipsReturned += after - before;
      }
      if (live.table.humans().length) return json(res, 409, { error: 'The organizer seat could not cash out safely. Retry without deleting the table.' });
      for (const seat of seats.filter((candidate) => candidate.isBot)) practiceChipsRemoved += live.table.stand(seat.userId, { tableClosing: true }).stack;
      if (live.table.occupiedSeats().length) return json(res, 409, { error: 'Cleanup could not finish safely. Retry without deleting the table.' });
      // Cleanup resolves seats, not subscriptions. Keep the same table and timer
      // for connected clients until the last viewer leaves or the host deletes it.
      if (live.clients.size) broadcastState(live.table);
      else clearTable(id);
      db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(u.login, 'cleanup_play_money_host_table', JSON.stringify({ id, seatsResolved: seats.length, chipsReturned, practiceChipsRemoved }));
      return json(res, 200, { ok: true, seatsResolved: seats.length, chipsReturned, practiceChipsRemoved });
    }

    if (p.startsWith('/api/tables/host/') && req.method === 'DELETE') {
      const u = requireUser(req, res); if (!u) return;
      const id = decodeURIComponent(p.slice('/api/tables/host/'.length));
      const t = db.prepare('SELECT * FROM tables WHERE id = ? AND owner_id = ? AND private = 1').get(id, u.id);
      if (!t) return json(res, 404, { error: 'not found' });
      const live = LIVE_TABLES.get(id);
      if (t.chip_economy && ['committed', 'disputed'].includes(organizerChipSpin.currentRound(id)?.state)) return json(res, 409, { error: 'Finish or reconcile the funded round first.' });
      if (live?.table.occupiedSeats().length || (t.chip_economy && db.prepare("SELECT 1 FROM organizer_chip_sessions WHERE table_id=? AND status='open'").get(id))) return json(res, 409, { error: 'Table has funded seats — ask players to leave or reconcile first.' });
      if (t.game !== 'spingold') organizerBilling.stopCash({ userId: u.id, tableId: id });
      db.exec('BEGIN IMMEDIATE');
      try {
        if (t.chip_economy) { organizerChipSpin.abortRound(id); organizerSpinTickets.refundTable(id); }
        db.prepare('DELETE FROM organizer_spin_schedule WHERE table_id=?').run(id);
        db.prepare('DELETE FROM tables WHERE id = ?').run(id);
        db.prepare('DELETE FROM table_mutes WHERE table_id = ?').run(id);
        db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(u.login, 'delete_host_table', id);
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
      if (live) { clearInterval(live.timer); LIVE_TABLES.delete(id); CUSTOM_CFG.delete(id); }
      return json(res, 200, { ok: true });
    }

    if (p.startsWith('/api/tables/host/') && p.endsWith('/mutes') && req.method === 'GET') {
      const u = requireUser(req, res); if (!u) return;
      const id = decodeURIComponent(p.slice('/api/tables/host/'.length, -'/mutes'.length));
      const t = db.prepare('SELECT id FROM tables WHERE id = ? AND owner_id = ?').get(id, u.id);
      if (!t) return json(res, 404, { error: 'not found' });
      const rows = db.prepare('SELECT m.user_id, u.nick FROM table_mutes m JOIN users u ON u.id = m.user_id WHERE m.table_id = ?').all(id);
      return json(res, 200, { muted: rows });
    }

    if (p.startsWith('/api/tables/host/') && p.endsWith('/mutes') && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const id = decodeURIComponent(p.slice('/api/tables/host/'.length, -'/mutes'.length));
      const t = db.prepare('SELECT id FROM tables WHERE id = ? AND owner_id = ?').get(id, u.id);
      if (!t) return json(res, 404, { error: 'not found' });
      const b = await readBody(req);
      const userId = Number(b.userId);
      if (!userId || userId === u.id) return json(res, 400, { error: 'invalid player' });
      if (b.muted) db.prepare('INSERT OR IGNORE INTO table_mutes (table_id,user_id) VALUES (?,?)').run(id, userId);
      else db.prepare('DELETE FROM table_mutes WHERE table_id = ? AND user_id = ?').run(id, userId);
      db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(u.login, b.muted ? 'table_mute' : 'table_unmute', `${id} user ${userId}`);
      return json(res, 200, { ok: true });
    }

    if (p === '/api/tables/host' && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const b = await readBody(req);
      if (b.economy !== undefined && !['play_money', 'organizer'].includes(b.economy)) return json(res, 400, { error: 'Invalid game economy.' });
      const playMoney = b.economy === 'play_money';
      const setup = playMoney ? playMoneySetup : (options) => organizerBilling.setup(options);
      // Preserve the host API's Hold'em fallback and authorize the actual format.
      const game = ['holdem', 'omaha', 'omaha5', 'omaha6', 'shortdeck', 'spingold'].includes(b.game) ? b.game : 'holdem';
      if (!playMoney && !requireManagement(u, tableManagementProduct(game), 'host_table_create', res)) return;
      const setupPayload = JSON.stringify({ ...b, freeWeekOnly: undefined });
      if (usageBilling && !playMoney) { const previous = organizerBilling.replay(u.id, b.idempotencyKey, setupPayload); if (previous) return json(res, 200, { ok: true, ...previous }); }
      const count = db.prepare('SELECT COUNT(*) AS n FROM tables WHERE owner_id = ? AND private = 1').get(u.id).n;
      if (count >= 8) return json(res, 400, { error: 'You already have 8 private tables' });
      if (game === 'spingold') {
        let spin;
        try { spin = privateSpinConfig(b); } catch (error) { return json(res, 400, { error: error.message }); }
        const spinTerms = !playMoney && chipEconomyEnabled ? organizerSpinOutcome(spin.min_buyin, b.rakePercent === undefined ? 5 : b.rakePercent) : null;
        const id = `home-spin-${u.id}-${randomBytes(16).toString('base64url')}`;
        const name = String(b.name || `${u.nick}'s Jackpot SNG`).trim().slice(0, 40) || 'Private Jackpot SNG';
        const launch = b.start_at ? Date.parse(b.start_at) : Date.now();
        if (!Number.isFinite(launch) || (b.start_at && launch <= Date.now())) return json(res, 400, { error: 'Choose a future Spin launch time.' });
        const created = setup({ userId: u.id, kind: 'spin', idempotencyKey: b.idempotencyKey, payload: setupPayload, resourceId: id, freeWeekOnly: b.freeWeekOnly === true, create: () => {
        if (db.prepare('SELECT COUNT(*) AS n FROM tables WHERE owner_id=? AND private=1').get(u.id).n >= 8) throw Object.assign(new Error('You already have 8 private tables'), { status: 400 });
        db.prepare(`INSERT INTO tables (id,name,game,category,sb,bb,ante,min_buyin,max_buyin,seats,speed,featured,enabled,sort,owner_id,private,bomb_pot)
          VALUES (?,?,?,'Private',?,?,0,?,?,?, ?,0,1,0,?,1,0)`)
          .run(id, name, spin.game, spin.sb, spin.bb, spin.min_buyin, spin.max_buyin, spin.seats, spin.speed, u.id);
        if (usageBilling || playMoney) db.prepare('INSERT INTO organizer_spin_schedule(table_id,start_at) VALUES (?,?)').run(id, new Date(launch).toISOString());
        if (spinTerms) db.prepare('UPDATE tables SET chip_economy=1,rake_percent=? WHERE id=?').run(spinTerms.rakePercent, id);
        if (playMoney) db.prepare('UPDATE tables SET play_money=1 WHERE id=?').run(id);
        db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(u.login, 'host_spin_table', id);
        return { id }; } });
        return json(res, 200, { ok: true, ...created });
      }
      const sb = Math.max(1, Math.round(Number(b.sb) || 100));
      const bb = Math.max(sb, Math.round(Number(b.bb) || sb * 2));
      const minBuyin = Math.max(bb, Math.round(Number(b.min_buyin) || bb * 20));
      const maxBuyin = Math.max(minBuyin, Math.round(Number(b.max_buyin) || minBuyin));
      if ((playMoney || chipEconomyEnabled) && ![sb, bb, minBuyin, maxBuyin].every((n) => Number.isSafeInteger(n) && n > 0 && n <= 9_000_000_000)) return json(res, 400, { error: 'Use bounded whole Cash Chips for stakes and buy-ins.' });
      const seats = Math.max(2, Math.min(9, Math.round(Number(b.seats) || 6)));
      if (seats > deckSeatLimit(game)) return json(res, 400, { error: `This game supports at most ${deckSeatLimit(game)} seats` });
      const rake = (playMoney || chipEconomyEnabled) ? validateCashRake({ rakePercent: b.rakePercent === undefined ? 5 : b.rakePercent, rakeCap: b.rakeCap === undefined ? 300 : b.rakeCap }) : null;
      const name = String(b.name || `${u.nick}'s table`).trim().slice(0, 40) || `${u.nick}'s table`;
      const id = `home-${u.id}-${randomBytes(16).toString('base64url')}`;
      const created = setup({ userId: u.id, kind: 'cash', idempotencyKey: b.idempotencyKey, payload: setupPayload, resourceId: id, freeWeekOnly: b.freeWeekOnly === true, create: () => {
        if (db.prepare('SELECT COUNT(*) AS n FROM tables WHERE owner_id=? AND private=1').get(u.id).n >= 8) throw Object.assign(new Error('You already have 8 private tables'), { status: 400 });
      db.prepare(`INSERT INTO tables (id,name,game,category,sb,bb,ante,min_buyin,max_buyin,seats,speed,featured,enabled,sort,owner_id,private,bomb_pot)
        VALUES (?,?,?,?,?,?,0,?,?,?, 'Normal',0,1,0,?,1,?)`)
        .run(id, name, game, 'Private', sb, bb, minBuyin, maxBuyin, seats, u.id, b.bombPot ? 1 : 0);
      if (rake) db.prepare('UPDATE tables SET chip_economy=?,rake_percent=?,rake_cap=? WHERE id=?').run(playMoney ? 0 : 1, rake.rakePercent, rake.rakeCap, id);
        if (playMoney) db.prepare('UPDATE tables SET play_money=1 WHERE id=?').run(id);
        db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(u.login, 'host_table', id);
      return { id }; } });
      return json(res, 200, { ok: true, ...created });
    }

    // ---------- tournaments ----------
    if (p === '/api/tournaments') {
      const u = userByToken(tokenFrom(req));
      const uid = u?.id || null;
      const readRows = () => db.prepare(`SELECT * FROM tournaments WHERE enabled=1 AND (COALESCE(private,0)=0 OR owner_id=?
        OR EXISTS (SELECT 1 FROM tourney_regs r WHERE r.tournament_id=tournaments.id AND r.user_id=?)
        OR EXISTS (SELECT 1 FROM tourney_award_entries a WHERE a.tournament_id=tournaments.id AND a.user_id=? AND a.entry_id IS NOT NULL)
        OR EXISTS (SELECT 1 FROM organizer_chip_tickets k WHERE k.tournament_id=tournaments.id AND k.holder_id=? AND k.state IN ('redeemed','consumed'))
        OR (chip_economy=1 AND ${clubAccessSql('tournaments.owner_id', '?')})
        OR ${phaseAccessSql('tournaments')}) ORDER BY start_at`).all(uid, uid, uid, uid, uid, uid, new Date().toISOString(), uid, uid);
      let rows=readRows();
      const covered=rows.filter(t=>isShowcaseId(t.id)&&t.status==='running'&&showcaseCoversActivePhase(t,Date.now()));
      // A visitor must never find the lobby without a running tournament: when none is running,
      // the keeper starts one now instead of waiting for its next tick.
      const needsCoverage=!covered.length;
      if(showcaseEnabled()&&needsCoverage){
        keepShowcaseTournaments();
        rows=readRows();
      }
      const regSet = new Set(u ? db.prepare('SELECT tournament_id FROM tourney_regs WHERE user_id = ?').all(u.id).map((r) => r.tournament_id) : []);
      const listedAt=Date.now();
      // Old results are history, not lobby: sending every finished event made the list 3.9 MB.
      // Registrations are deleted on bust and completion, so an entrant is found in the durable
      // entry and wallet records instead.
      const entered=new Set(regSet);
      if(u) for(const r of db.prepare(`SELECT tournament_id FROM tourney_award_entries WHERE user_id=?
        UNION SELECT tournament_id FROM transactions WHERE user_id=? AND tournament_id IS NOT NULL`).all(u.id,u.id)) entered.add(String(r.tournament_id));
      const visible=rows.filter(t=>!(isShowcaseId(t.id)&&t.status==='running'&&!showcaseCoversActivePhase(t,listedAt))&&keepInTournamentList(t,listedAt,entered));
      if (u) {
        for (const t of visible) {
          if (t.phase_type !== 'final' || !t.phase_group || t.status === 'completed' || t.status === 'cancelled') continue;
          if (TOURNAMENT_ROOMS.get(t.id)?.isFinished(u.id)) continue;
          const runKey = t.status === 'running' ? phaseRunKey(t) : null;
          const qualified = runKey
            ? db.prepare('SELECT 1 FROM tournament_phase_qualifiers WHERE phase_group=? AND user_id=? AND claimed_by=? LIMIT 1').get(t.phase_group, u.id, runKey)
            : db.prepare('SELECT 1 FROM tournament_phase_qualifiers WHERE phase_group=? AND user_id=? AND claimed_by IS NULL LIMIT 1').get(t.phase_group, u.id);
          if (qualified) regSet.add(t.id);
        }
      }
      const regs = [...regSet];
      const bots = botEntrants();
      const lookup = ticketLookup(db, u?.id);
      const tournaments = visible.map(event => {
        const t = withBotCount(finalLobbyRow(event), bots);
        const active = t.status === 'registering' || t.status === 'running';
        // Quote the same contributions as settlement, before the guarantee tops them up.
        // Final Day seats are carried stacks. The only funding comes from the flights.
        const row = { ...t, prizePool: t.prizePool ?? tournamentPrizePool(event) };
        if (active && t.gtd > 0 && !t.chip_economy && t.phase_type !== 'day1' && row.overlay == null) {
          const funded = t.phase_type === 'final' ? t.extra_prize_pool : tournamentPrizePool({ ...event, gtd: 0 });
          row.overlay = Math.max(0, t.gtd - (funded || 0));
        }
        if (isFlipGo(t)) return { ...row, flipEntries: flipEntrySummary(db, t), entry_closes_at: flipFlightClosesAt(t, 8) };
        if (active && t.phase_type !== 'final') row.registrationFull = fullForNewEntry(t, TOURNAMENT_ROOMS.get(t.id));
        if (!isShortDeckBounty(t)) row.entryTicket = entryTicket(t, lookup);
        return row;
      });
      return await jsonLarge(res, 200, { tournaments, registered: regs });
    }

    if (p === '/api/tournaments/host' && req.method === 'GET') {
      const u = requireUser(req, res); if (!u) return;
      const rows = db.prepare("SELECT * FROM tournaments WHERE owner_id = ? AND private = 1 AND NOT (enabled = 0 AND status = 'cancelled') ORDER BY start_at").all(u.id);
      const organizerTypes = Object.fromEntries(Object.entries(organizerTypeSupport('organizer')).map(([k]) => [k, { supported: false, reason: CORE_CASH_CHIPS_CLOSED }]));
      return json(res, 200, { tournaments: rows, coreTypes: { play_money: organizerTypeSupport('play_money'), organizer: organizerTypes } });
    }

    if (p.startsWith('/api/tournaments/host/') && req.method === 'DELETE') {
      const u = requireUser(req, res); if (!u) return;
      const id = decodeURIComponent(p.slice('/api/tournaments/host/'.length));
      const t = db.prepare('SELECT * FROM tournaments WHERE id = ? AND owner_id = ? AND private = 1').get(id, u.id);
      if (!t) return json(res, 404, { error: 'not found' });
      if (t.status !== 'registering') return json(res, 409, { error: 'Tournament has started' });
      const problem = finalCancellationProblem(t);
      if (problem) return json(res, 409, { error: problem });
      if (isShortDeckBounty(t) && t.entrants) return json(res,409,{error:'Registered players must unregister before cancellation'});
      // Refunds and the closing are saved together: an event is never refunded and still open.
      inAdminTransaction(() => {
        if (t.chip_economy) organizerChipEvents.cancelEvent({ organizerId: u.id, tournamentId: id });
        else { refundCancelledTournament(t, `Cancelled ${t.name}`); refundSetupFee(t); }
        if (usesFormatPlayWallet(t) || isShortDeckBounty(t) || hasTournamentHistory(id))
          db.prepare("UPDATE tournaments SET enabled=0,status=CASE WHEN status IN ('registering','running') THEN 'cancelled' ELSE status END WHERE id=?").run(id);
        else db.prepare('DELETE FROM tournaments WHERE id = ?').run(id);
        db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(u.login, 'delete_host_tournament', id);
      });
      disposeTournamentRoom(id, { force: true });
      return json(res, 200, { ok: true });
    }

    if (p === '/api/tournaments/host' && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const b = await readBody(req);
      if (b.economy !== undefined && !['play_money', 'organizer'].includes(b.economy)) return json(res, 400, { error: 'Invalid game economy.' });
      if (b.type !== undefined) return hostCoreTournament(u, b, res);
      const playMoney = b.economy === 'play_money';
      const rules = reloadRules(b);
      const hasReloads = Object.values(rules).some(Boolean);
      const setup = playMoney ? playMoneySetup : (options) => organizerBilling.setup(options);
      if (!playMoney && !requireManagement(u, 'tournaments-manager', 'host_tournament_create', res)) return;
      const setupPayload = JSON.stringify({ ...b, freeWeekOnly: undefined });
      if (usageBilling && !playMoney) { const previous = organizerBilling.replay(u.id, b.idempotencyKey, setupPayload); if (previous) return json(res, 200, { ok: true, ...previous }); }
      const activeTournaments = db.prepare("SELECT COUNT(*) AS n FROM tournaments WHERE owner_id=? AND private=1 AND status NOT IN ('completed','cancelled')");
      const count = activeTournaments.get(u.id).n;
      if (count >= 8) return json(res, 400, { error: 'You already have 8 active private tournaments' });
      const name = String(b.name || `${u.nick}'s tournament`).trim().slice(0, 60) || `${u.nick}'s tournament`;
      const format = ['NLH', 'PLO', 'Short Deck'].includes(b.format) ? b.format : 'NLH';
      const game = format === 'PLO' ? 'omaha' : format === 'Short Deck' ? 'shortdeck' : 'holdem';
      const buyin = Math.max(0, Math.round(Number(b.buyin) || 0));
      const fee = Math.max(0, Math.round(Number(b.fee) || 0));
      const startingStack = Math.max(100, Math.round(Number(b.starting_stack) || 10000));
      const blindSpeed = Math.max(1, Math.min(120, Math.round(Number(b.blind_speed) || 8)));
      const lateReg = !playMoney && chipEconomyEnabled && !hasReloads ? 0 : Math.max(0, Math.min(600, Math.round(Number(b.late_reg ?? 90)) || 0));
      if (b.table_size !== undefined && ![6, 8, 9].includes(b.table_size)) return json(res, 400, { error: 'Use 6, 8 or 9 seats per table.' });
      const pko = playMoney && game === 'shortdeck' && b.mode === 'BOUNTY';
      const maxPlayers = playerLimit(b.max_players);
      if (maxPlayers === null) return json(res, 400, { error: PLAYER_LIMIT_ERROR });
      const mode = ['STANDARD', 'BOUNTY', 'MYSTERY', 'SATELLITE', 'FLIP'].includes(b.mode) ? b.mode : 'STANDARD';
      if (pko && (!(Number(b.bounty)>0) || Number(b.bounty)>buyin || maxPlayers<3)) return json(res,400,{error:'Configure at least three seats and a positive bounty included in the buy-in.'});
      if (!playMoney && chipEconomyEnabled && rules.reentry_max) return json(res, 400, { error: 'Re-entry is not supported on Cash Chip tournaments yet; use Rebuy/Add-on instead.' });
      if (mode === 'SATELLITE' && Object.values(rules).some(Boolean)) return json(res, 400, { error: 'Satellites do not support re-entry, rebuys or add-ons.' });
      // `target_stack:<n>` marks house target-stack satellites; an organizer label in that form would switch on their settlement.
      if (RESERVED_TICKET_LABEL.test(String(b.ticket || ''))) return json(res, 400, { error: 'That ticket label is reserved. Choose another label.' });
      if (playMoney && ![buyin, fee, startingStack, Number(b.bounty || 0)].every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 9_000_000_000)) return json(res, 400, { error: 'Use bounded whole Play Money chips.' });
      const freeEntry = !playMoney && chipEconomyEnabled && buyin === 0;
      if (freeEntry && (fee > 0 || Number(b.bounty) > 0 || mode !== 'STANDARD' || hasReloads)) return json(res, 400, { error: 'A free tournament has no fee, bounty, seat prize, rebuy or add-on. Choose Standard, or set a buy-in.' });
      if (!playMoney && chipEconomyEnabled && (![buyin, fee, startingStack, Number(b.bounty || 0)].every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 9_000_000_000))) return json(res, 400, { error: 'Use whole Cash Chips.' });
      if (bountyMode({mode}) && (!Number.isSafeInteger(Number(b.bounty || 0)) || Number(b.bounty || 0) < 0 || Number(b.bounty || 0) > buyin))
        return json(res, 400, { error: 'Bounty must be a whole amount within the buy-in.' });
      const startMs = b.start_at ? Date.parse(b.start_at) : Date.now() + 3600000;
      if (!Number.isFinite(startMs) || startMs <= Date.now()) return json(res, 400, { error: 'Choose a future tournament start time.' });
      const start = new Date(startMs).toISOString();
      let chipSatelliteTarget = null;
      if (!playMoney && chipEconomyEnabled && mode === 'SATELLITE') {
        const targetId = String(b.target_tournament_id || '').trim();
        if (!targetId) return json(res, 400, { error: 'Choose the target tournament for this satellite.' });
        const target = db.prepare('SELECT * FROM tournaments WHERE id=? AND enabled=1').get(targetId);
        const targetStart = Date.parse(target?.start_at);
        if (!target || target.owner_id !== u.id || target.private !== 1 || target.chip_economy !== 1 || target.mode !== 'STANDARD' || target.status !== 'registering' || target.phase_type === 'final' || !Number.isFinite(targetStart) || targetStart <= startMs) {
          return json(res, 400, { error: 'Cash Chip satellites can only target one of your future Cash Chip standard tournaments.' });
        }
        const seatPrice = Number(target.buyin || 0) + Number(target.fee || 0);
        if (!Number.isSafeInteger(seatPrice) || seatPrice < 1) return json(res, 400, { error: 'Choose a target with a positive entry cost (buy-in plus fee).' });
        const needed = Math.max(2, Math.ceil(seatPrice / buyin));
        if (needed > maxPlayers) return json(res, 400, { error: `One seat needs ${needed} entries at this buy-in, more than the ${maxPlayers}-player limit. Raise the buy-in or the limit.` });
        chipSatelliteTarget = { id: target.id, name: target.name, seatPrice };
      }
      const ticketLabel = chipSatelliteTarget
        ? (String(b.ticket || '').trim().slice(0, 80) || (RESERVED_TICKET_LABEL.test(String(chipSatelliteTarget.name || '')) ? 'Target Seat' : chipSatelliteTarget.name))
        : String(b.ticket || '').slice(0, 80);
      const id = `home-t-${u.id}-${randomBytes(16).toString('base64url')}`;
      const created = setup({ userId: u.id, kind: 'tournament', idempotencyKey: b.idempotencyKey, payload: setupPayload, resourceId: id, freeWeekOnly: b.freeWeekOnly === true, create: () => {
        if (activeTournaments.get(u.id).n >= 8) throw Object.assign(new Error('You already have 8 active private tournaments'), { status: 400 });
      db.prepare(`INSERT INTO tournaments (id,name,game,buyin,fee,gtd,start_at,status,max_players,entrants,starting_stack,blind_speed,late_reg,format,mode,bounty,ticket,enabled,owner_id,private)
        VALUES (?,?,?,?,?,0,?, 'registering', ?, 0, ?, ?, ?, ?, ?, ?, ?, 1, ?, 1)`)
        .run(id, name, game, buyin, fee, start, maxPlayers, startingStack, blindSpeed, lateReg, format, mode, Math.max(0, Number(b.bounty) || 0), ticketLabel, u.id);
      if (b.table_size !== undefined) db.prepare('UPDATE tournaments SET table_size=? WHERE id=?').run(b.table_size, id);
      saveBreakSettings(id, b);
      configureReloads(id, rules, (!playMoney && chipEconomyEnabled) ? buyin : 0);
      if (!playMoney && chipEconomyEnabled) db.prepare('UPDATE tournaments SET chip_economy=1 WHERE id=?').run(id);
      if (hasReloads && !playMoney && chipEconomyEnabled) db.prepare("UPDATE tournaments SET payout_curve='gg' WHERE id=?").run(id);
      if (chipSatelliteTarget) {
        db.prepare("UPDATE tournaments SET target_tournament_id=?,target_buyin=?,satellite_auto_end=1,payout_curve='gg' WHERE id=?")
          .run(chipSatelliteTarget.id, chipSatelliteTarget.seatPrice, id);
      }
        if (playMoney) db.prepare('UPDATE tournaments SET play_money=1,ruleset=?,max_players=? WHERE id=?').run(pko ? 'play_short_deck_pko' : '',maxPlayers,id);
        db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(u.login, 'host_tournament', id);
      return { id }; } });
      return json(res, 200, { ok: true, ...created });
    }

    // Where a spectator should watch this tournament: the busiest live flight.
    if (p.startsWith('/api/tournaments/') && p.endsWith('/watch') && req.method === 'GET') {
      const u = requireUser(req, res); if (!u) return;
      const id = decodeURIComponent(p.slice('/api/tournaments/'.length, -'/watch'.length));
      if (!canViewTournament(id, u.id)) return json(res, 404, { error: 'not found' });
      const flip=flipSpectator(db,id,url.searchParams.get('session'));
      if(flip)return json(res,200,{flip});
      const room = TOURNAMENT_ROOMS.get(id);
      const flights = room ? room.flightState().filter((flight) => flight.players.length) : [];
      if (!flights.length) return json(res, 404, { error: 'This tournament has no live table' });
      const busiest = flights.sort((a, b) => b.players.length - a.players.length)[0];
      const stats = room.stats();
      return json(res, 200, {
        ok: true,
        tableId: busiest.id,
        tableIndex: busiest.index,
        tables: stats.tables,
        playersLeft: stats.playersLeft,
      });
    }

    if (/^\/api\/tournaments\/[^/]+\/flip-flights$/.test(p) && req.method==='GET') {
      const u=requireUser(req,res);if(!u)return;
      const id=p.split('/')[3],t=db.prepare('SELECT * FROM tournaments WHERE id=? AND enabled=1').get(id);
      if(!isFlipGo(t) || (t.private&&!canViewTournament(id,u.id) && !db.prepare('SELECT 1 FROM tournament_invites WHERE tournament_id=? AND token=?').get(id,req.headers['x-tournament-invite']||'')))return json(res,404,{error:'Tournament not found'});
      const goAt=projectedGoStart(db,t);
      return json(res,200,{flights:flipFlights(db,id,u.id),goAt,legacy:goAt===null || goAt===Date.parse(t.start_at)});
    }
    if (req.method === 'GET' && /^\/api\/tournaments\/[^/]+$/.test(p)) {
      const id = decodeURIComponent(p.slice('/api/tournaments/'.length));
      const t = db.prepare('SELECT * FROM tournaments WHERE id = ? AND enabled = 1').get(id);
      if (!t) return json(res, 404, { error: 'not found' });
      if (t.private && !canViewTournament(id, userByToken(tokenFrom(req))?.id)) return json(res, 404, { error: 'not found' });
      const room = t.status === 'running' ? TOURNAMENT_ROOMS.get(id) : null;
      // Final Go hands persist the locked prize ladder. Flight purchases are not
      // the Go field, and a completed room may already have been retired.
      const savedGo=isFlipGo(t)&&t.status==='completed'
        ? db.prepare("SELECT meta FROM hands WHERE tournament_id=? AND table_id LIKE 'tourney-%' ORDER BY id DESC LIMIT 1").get(id) : null;
      const savedGoMeta=savedGo ? JSON.parse(savedGo.meta||'{}') : null;
      const goAwards=savedGoMeta?.goAwards;
      const qualifiers = t.status === 'registering' && t.phase_type === 'final' && t.phase_group
        ? loadResolvedPhaseQualifiers(db, t.phase_group, t.day1_carry_mode) : null;
      const listed = finalLobbyRow(t, qualifiers);
      const kept=finalStandings(db,t);
      const flipEntries=isFlipGo(t)?flipEntrySummary(db,t):null;
      const formingFlip=flipEntries && flipEntries.goQualifiers==null;
      const settledLegacy=isFlipGo(t) && t.status==='completed' && !goAwards?.length ? settledGoLadder(db,id,tournamentPrizePool(t)) : null;
      let payouts = settledLegacy ?? (formingFlip
        ? flipEntries.qualifiedPlayers>0 ? (goPrizeTables.select(t.id,tournamentPrizePool(t),flipEntries.qualifiedPlayers)?.payouts ?? flipGoPrizes(tournamentPrizePool(t),flipEntries.qualifiedPlayers)) : []
        : Array.isArray(goAwards) && goAwards.length
        ? goAwards.map((amount,i)=>({place:i+1,amount}))
        : room ? room.payouts()
        : kept?.payouts ? kept.payouts
        : isMysteryBattle(t) ? mysteryBattlePayouts()
        : t.payout_curve === 'gg'
        ? ggPayoutTable(listed.entrants, listed.prizePool ?? tournamentPrizePool(t), { mode: t.mode, ticket: t.ticket, targetBuyin: t.target_buyin || 0 })
        : payoutTable(t.entrants, tournamentPrizePool(t), { mode: t.mode, ticket: t.ticket, ticketValue: satelliteTicketValue(t) }));
      const countryOf = db.prepare('SELECT country FROM users WHERE id = ?');
      const registrants = qualifiers ? qualifiers.map(q => ({id:q.userId, nick:q.nick, stack:q.stack, country:countryOf.get(q.userId)?.country}))
        : t.status === 'registering'
        ? [...db.prepare(`SELECT u.id, u.nick, u.country, EXISTS(SELECT 1 FROM play_rotation_bots b WHERE b.user_id=u.id) AS isBot FROM tourney_regs r JOIN users u ON u.id = r.user_id
            WHERE r.tournament_id = ? ORDER BY r.created_at, r.rowid`).all(id), ...showcaseRegistrants(t)]
        : [];
      const counts = new Map(db.prepare('SELECT user_id,entry_count FROM tourney_award_entries WHERE tournament_id=? AND entry_id IS NOT NULL')
        .all(id).map(r => [r.user_id,r.entry_count]));
      const lobby = tournamentLobby({ t, room, full: fullForNewEntry(t, room), registrants, countryOf: (uid) => countryOf.get(uid)?.country || '' });
      let flightClock;
      if(isFlipGo(t) && !t.chip_economy && ['registering','running'].includes(t.status) && !hasLegacyFlipEntries(t.id)){
        const flights=flipFlights(db,id,null);
        flightClock=flights.filter(f=>f.phase==='registering').map(({flight,closesAt})=>({flight,closesAt}));
        if(!room && t.status==='running'){
          lobby.players=flipRunningLobby(db,id,uid=>rotation.isBot(uid));
          lobby.playersLeft=lobby.players.filter(p=>p.flipStatus!=='Eliminated').length;
        }
        const open=flights.filter(f=>f.open);
        const endsAt=(open.at(-1)??flights.at(-1)).closesAt;
        lobby.lateReg={minutes:(endsAt-Date.parse(t.start_at))/60000,endsAt,closesAtLevel:null,
          full:!open.length && flights.some(f=>f.phase==='registering'),open:open.length>0};
      }
      const finishedGo = isFlipGo(t) && t.status==='completed'
        ? completedGoResults(db,id,flipEntries?.goQualifiers ?? goAwards?.length,{skipped:db.prepare('SELECT stage FROM flip_event_state WHERE event=?').get(id)?.stage==='go_skipped'}) : null;
      const ticketReference = t.mode === 'SATELLITE' && t.status === 'completed'
        ? 'satellite:ticket:' + id + satelliteRunKey(t) : null;
      const targetStackResults=!t.chip_economy && t.status==='completed' && /^target_stack:\d+$/.test(String(t.ticket||'')) ? completedTargetStackResults(db,t,kept?.players?.length ? null : ticketReference) : null;
      const pkoFinished=t.status==='completed' && !t.chip_economy && t.ruleset==='play_holdem_pko' ? completedPlayPkoResults(t) : null;
      const finished = (t.chip_economy && t.status==='completed' ? clubEventResults.standings(t) : null) ?? (finishedGo ? withFlipFlightFinishes(db,id,finishedGo) : null) ?? pkoFinished ?? targetStackResults
        ?? (kept && isFlipGo(t) && !t.chip_economy ? withFlipFlightFinishes(db,id,kept.players) : kept?.players) ?? (t.status==='completed' && !t.chip_economy ? completedTournamentResults(db,t) : null);
      // A finished Play Money Flip & Go or Hold'em PKO shows what was actually credited in PLAY
      // (deal credits included) as its payouts (public 86da000, c3666b6).
      const settledFrom=pkoFinished ?? (isFlipGo(t) && t.status==='completed' && !t.chip_economy ? flipFinishedLobby(db,id,uid=>rotation.isBot(uid)) : kept?.deal ? kept.players : null);
      const settledAwards=settledFrom ? settledFrom.filter(p=>p.payout>0).map(p=>({id:p.id,nick:p.nick,place:p.rank,amount:p.payout})) : null;
      if(settledAwards?.length) payouts=settledAwards.filter(p=>p.place!=null).map(({place,amount})=>({place,amount}));
      // A qualifying flight pays no places, including before its room opens.
      if (t.phase_type === 'day1') payouts = [];
      // Funded rotation bots stay labelled as bots in finished standings (public flip-public-rotation).
      const lobbyPlayers = (finished ? finished.map(p=>({...p,isBot:!!p.isBot||rotation.isBot(p.id),country:countryOf.get(p.id)?.country || '',
        ...(p.ticket && t.target_tournament_id ? {targetTournamentId:t.target_tournament_id} : {})})) : lobby.players).map(p=>({...p,isBot:!!p.isBot||(!!p.finished&&rotation.isBot(p.id)),entryCount:counts.get(p.id)||1,
        ...(bountyMode(t) && t.mode==='BOUNTY' ? {bounty:p.finished && p.bounty != null ? p.bounty : p.isBot && !rotation.isBot(p.id)?0:room?bounties.head(t,p.id):bountyPart(t)} : {})}));
      const champion=finished && lobbyPlayers.find(p=>p.rank===1);
      const boundedInt=(value,fallback,min,max)=>Number.isSafeInteger(Number(value)) && value!=null
        ? Math.max(min,Math.min(max,Number(value))) : fallback;
      const offset=boundedInt(url.searchParams.get('playersOffset'),0,0,Number.MAX_SAFE_INTEGER);
      const limit=boundedInt(url.searchParams.get('playersLimit'),LOBBY_PLAYER_LIMIT,1,LOBBY_PLAYER_LIMIT);
      const search=(url.searchParams.get('playersSearch')||'').trim().toLowerCase().slice(0,128);
      const matched=search ? lobbyPlayers.filter(p=>p.nick.toLowerCase().includes(search)) : lobbyPlayers;
      const viewer = userByToken(tokenFrom(req));
      const satelliteSeatOutcome = viewer && ticketReference ? satelliteReceipt(t, viewer.id) : null;
      const entrantId = viewer?.id;
      const previous = lastResult(db, t, entrantId);
      const entries = entrantId && counts.get(entrantId);
      const reentry = entries && t.status === 'running' && !db.prepare('SELECT 1 FROM tourney_regs WHERE tournament_id=? AND user_id=?').get(id, entrantId)
        ? { entries, remaining: t.reentry_max === -1 ? null : Math.max(0, 1 + (t.reentry_max || 0) - entries) }
        : undefined;
      return json(res, 200, {
        tournament: isShortDeckBounty(t) ? {...t,...entryCounts(db,t), activeEntries:db.prepare('SELECT COUNT(*) n FROM tourney_regs WHERE tournament_id=?').get(id).n,
          myEntries:playEntry(db,t,userByToken(tokenFrom(req))?.id || 0)?.entries || 0} : isFlipGo(t)?{...withBotCount(t, botEntrants()),flipEntries,flightClock,go_starts_at:projectedGoStart(db,t),entry_closes_at:flipFlightClosesAt(t,8)}:{...withBotCount(listed, botEntrants()), reentry, entryTicket: entryTicket(t, ticketLookup(db, entrantId))},
        prizePool: listed.prizePool ?? tournamentPrizePool(t),
        payouts,
        placesPaid: payouts.length,
        bubble: !payouts.length || settledAwards?.length || settledLegacy || formingFlip || (Array.isArray(goAwards) && goAwards.length>0) || (flipEntries?.goQualifiers && payouts.length>=flipEntries.goQualifiers) ? null : bubblePlace(payouts),
        finalBlinds: savedGoMeta?.blinds ?? kept?.blinds ?? null,
        ...(champion ? {champion:{id:champion.id,nick:champion.nick}} : {}),
        ...(previous ? {lastResult:{...previous,players:previous.players.map(p=>({...p,isBot:p.isBot||rotation.isBot(p.id)}))}} : {}),
        playersLeft: room ? room.stats().playersLeft : null,
        ...lobby,
        ...(t.status==='running' && isFlipGo(t) && !room ? {tables:flipLobbyTables(db,id) ?? lobby.tables} : {}),
        addonBreak: addonBreak(room?.tournament),
        ...(settledAwards ? {settledAwards} : {}),
        players: matched.slice(offset, offset+limit),
        ...(satelliteSeatOutcome ? { satelliteSeatOutcome } : {}),
        playersPage:{total:lobbyPlayers.length,matched:matched.length,offset,limit,hasMore:offset+limit<matched.length,
          snapshot:createHash('sha256').update(JSON.stringify(lobbyPlayers)).digest('hex')},
        ...(bountyMode(t) && t.mode==='MYSTERY' ? mysteryLobby(t,room,payouts.length) : {}),
      });
    }

    if (/^\/api\/tournaments\/[^/]+\/invitation$/.test(p) && req.method === 'POST') {
      const id = p.split('/')[3];
      const invite = (await readBody(req))?.invite;
      const offer = typeof invite === 'string' && db.prepare(`SELECT t.id,t.name,t.buyin,t.fee,t.chip_economy,t.play_money,t.payout_curve,t.n_stacks,t.starting_stack,t.ruleset FROM tournaments t
        JOIN tournament_invites i ON i.tournament_id=t.id WHERE t.enabled=1 AND t.private=1 AND t.id=? AND i.token=?`).get(id, invite);
      if (!offer) return json(res, 404, { error: 'Invitation not found' });
      const {ruleset, ...terms} = offer;
      return json(res, 200, ruleset==='play_flip_go' && !terms.chip_economy ? offer : terms);
    }

    if (/^\/api\/tournaments\/[^/]+\/invite$/.test(p) && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const id = p.split('/')[3];
      if (!db.prepare('SELECT 1 FROM tournaments WHERE id=? AND private=1 AND owner_id=?').get(id, u.id)) return json(res, 403, { error: 'Tournament owner required' });
      db.prepare('INSERT INTO tournament_invites VALUES(?,?) ON CONFLICT(tournament_id) DO NOTHING').run(id, randomUUID());
      return json(res, 200, { invite: db.prepare('SELECT token FROM tournament_invites WHERE tournament_id=?').get(id).token });
    }

    if (p.startsWith('/api/tournaments/') && p.endsWith('/register') && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const id = p.split('/')[3];
      let t = db.prepare('SELECT * FROM tournaments WHERE id = ?').get(id);
      if (!t) return json(res, 404, { error: 'not found' });
      const ranIt = staffEntryRefusal(u, t);
      if (ranIt) return json(res, 403, { error: ranIt });
      if (t.chip_economy) {
        if (!chipEconomyEnabled) return json(res, 409, { error: 'Cash Chips are disabled.' });
        if (t.buyin === 0 && t.fee === 0) {
          const body = await readBody(req);
          // Another tab may have signed in to a different account since: the invitation was not kept for it.
          if (body?.inviteHolder !== undefined && body.inviteHolder !== u.id) return json(res, 409, { error: 'You are signed in to another account in another tab. Reload this page to continue.' });
          const invited = typeof body?.invite === 'string' && !!db.prepare('SELECT 1 FROM tournament_invites WHERE tournament_id=? AND token=?').get(id, body.invite);
          if (t.owner_id !== u.id && !invited && !organizerClubs.canEnter(t.owner_id, u.id)) return json(res, 403, { error: 'This free tournament is for club members and invited players.' });
          return json(res, 200, { ok: true, ...organizerChipEvents.enterFree({ userId: u.id, tournamentId: id }) });
        }
        const ticket = db.prepare("SELECT id FROM organizer_chip_tickets WHERE tournament_id=? AND holder_id=? AND state='issued' ORDER BY created_at LIMIT 1").get(id, u.id);
        if (!ticket) return json(res, 409, { error: 'Buy or receive a ticket for this tournament first.' });
        return json(res, 200, { ok: true, ...organizerChipEvents.redeemTicket({ userId: u.id, ticketId: ticket.id }) });
      }
      const nStacks = Number(t.n_stacks) || 1;
      const body=(isFlipGo(t)||t.private||nStacks>1)?await readBody(req):{};
      // N-Stack: the player may start with more than one of their stacks in play.
      const startStacks = parseStartStacks(nStacks > 1 ? body?.startStacks : undefined, nStacks);
      if (startStacks === null) return json(res, 400, { error: `Choose 1 to ${nStacks} stacks to start with` });
      // A busted player's registration row is gone; their entry record, or a seat won through a
      // satellite, shows they were let in.
      const enteredBefore = !!getReentryRecord(db, id, u.id) || admittedBySatellite(db, id, u.id);
      if (t.private && t.owner_id !== u.id && !reentryInviteWaived({ enteredBefore, reentryMax: t.reentry_max })) {
        const invite = body?.invite;
        // The page sends the account it kept the invitation for. Another tab may have signed in to a
        // different account since, and these credentials are that account's: it must not use it.
        if (body?.inviteHolder !== undefined && body.inviteHolder !== u.id) return json(res, 409, { error: 'You are signed in to another account in another tab. Reload this page to continue.' });
        if (typeof invite !== 'string' || !db.prepare('SELECT 1 FROM tournament_invites WHERE tournament_id=? AND token=?').get(id, invite)) return json(res, 403, { error: 'A tournament invitation is required' });
      }
      if(isMysteryBattle(t)&&(t.status!=='registering'||t.entrants>=18))return json(res,409,{error:'Mystery Battle field closed'});
      if(isFlipGo(t)){
        const legacy=hasLegacyFlipEntries(id);
        if(!legacy){
          if(body.flights!==undefined){
            if(body.flight!==undefined)return json(res,400,{error:'Select one flight or multiple flights'});
            try{return json(res,200,registerFlipPlayFlights(db,id,u.id,body.flights,body.stacks));}
            catch(e){return json(res,e.status||400,{error:e.message});}
          }
          const explicit=body.flight!==undefined||body.stacks!==undefined;
          const auto=explicit?null:flipFlights(db,id,u.id).find(f=>f.open);
          try{return json(res,200,registerFlipPlayStacks(db,id,u.id,explicit?body.flight:auto?.flight,explicit?body.stacks:1));}
          catch(e){return json(res,e.status||400,{error:e.message});}
        }
        if(body.flight!==undefined||body.flights!==undefined||body.stacks!==undefined)return json(res,409,{error:'This previously booked event uses single-stack registration'});
      }
      if(isFlipGo(t) && (t.status!=='registering'||t.entrants>=18))return json(res,409,{error:'Flip Stage registration closed'});
      if (isShortDeckBounty(t)) {
        try { changeEntry(db,t,u.id); } catch(e) { return json(res,400,{error:e.message}); }
        const updated = {...t, entrants:t.entrants + 1};
        const room = t.status === 'running' ? ensureTournamentRoom(updated) : TOURNAMENT_ROOMS.get(id);
        if (room) Object.assign(room.tournament, {entrants:updated.entrants, prizePool:playPool(updated)});
        if (t.status==='running') {
          const result = room.seatRegistrants([u],{stack:t.starting_stack});
          scheduleTournamentRoomSave(room);
          if (result.failed.length) return json(res,202,{ok:true,seatPending:true});
        }
        return json(res,200,{ok:true});
      }
      const already = db.prepare('SELECT entry_id FROM tourney_regs WHERE tournament_id = ? AND user_id = ?').get(id, u.id);
      if (t.phase_type === 'final') {
        return json(res, 403, { error: 'Final Phase entry requires qualifying from a Day 1 flight' });
      }
      const room = t.status === 'running' ? ensureTournamentRoom(t) : null;
      const liveRoom = room || TOURNAMENT_ROOMS.get(id);
      const seatedNow = !!liveRoom?.tableOf(u.id);
      const reentryMax = Number(t.reentry_max) || 0;
      const priorReentry = reentryMax !== 0 ? getReentryRecord(db, id, u.id) : null;
      const canReenter = reentryMax !== 0 && !seatedNow && t.status === 'running'
        && (reentryMax < 0 || (priorReentry?.entries || 0) < reentryMax + 1);
      if (already && !canReenter) return json(res, 400, { error: 'Already registered' });
      if (room && !isShowcaseId(id) && hasSpentEntry(id, u.id)) {
        const count = db.prepare('SELECT entry_count FROM tourney_award_entries WHERE tournament_id=? AND user_id=?').get(id,u.id)?.entry_count ?? 0;
        if (!room.isFinished(u.id) || room.tableOf(u.id) || (t.reentry_max !== -1 && count > t.reentry_max))
          return json(res,400,{error:'You already entered this tournament'});
      }
      if (room) closeAtMoney(room, room.playersRemaining());
      // A GG event closes late registration when the field reaches the money. Evaluate that
      // now: waiting for the two-second sweep let a paid entry in after the bubble had burst.
      if (room && t.payout_curve === 'gg') room.syncLifecycle();
      const registrationClosedAt = room
        ? Number(db.prepare('SELECT registration_closed_at FROM tournaments WHERE id = ?').get(id)?.registration_closed_at) || 0
        : Number(t.registration_closed_at) || 0;
      if (t.itm_closed || room?.tournament.itm_closed) return json(res,400,{error:'Registration closed: field in the money'});
      if (isShowcaseId(id) && liveRoom?.isFinished(u.id)) return json(res, 400, { error: 'You already played this demo tournament' });
      if (!t.enabled || !['registering', 'running'].includes(t.status)) return json(res, 400, { error: 'Registration is closed' });
      if (rotationEnabled && t.status === 'registering' && houseBotTarget(t) && tournamentIsFull(t, room)) {
        houseBots.reconcile(t, { reserve: 1, limit: 0 });
        t = db.prepare('SELECT * FROM tournaments WHERE id = ?').get(id);
      }
      if (tournamentIsFull(t, room)) return json(res, 400, { error: 'Tournament is full' });
      const startAt = Date.parse(t.start_at);
      const lateEnd = registrationClosedAt || (Number.isFinite(startAt) ? startAt + (Number(t.late_reg) || 0) * 60000 : null);
      if ((room && !t.late_reg) || (lateEnd != null && Date.now() >= lateEnd)) {
        return json(res, 400, { error: 'Late registration closed' });
      }
      if (t.payout_curve === 'gg' && countUserLiveTournamentSeats(TOURNAMENT_ROOMS, LIVE_TABLES, u.id) >= MAX_CONCURRENT_TOURNAMENT_TABLES) {
        return json(res, 409, { error: `You cannot play more than ${MAX_CONCURRENT_TOURNAMENT_TABLES} tournament tables simultaneously` });
      }
      const total = t.buyin + t.fee;
      // A matching typed ticket pays the entry (registerTournamentEntry redeems it), so no cash is needed.
      const ticketPays = !carriesBounty(t) && findUsableTicket(db, { userId: u.id, tournament: t });
      const expected = url.searchParams.get('ticketId');
      const changed = () => json(res, 409, { error: 'Ticket changed. Refresh the lobby and try again.' });
      if (expected !== null && (!ticketPays || String(ticketPays.id) !== expected)) return changed();
      if (!ticketPays && u.balance < total * (usesFormatPlayWallet(t)?100:1)) return json(res, 400, { error: 'Insufficient balance' });
      const earlyBird = t.status === 'registering' && Number.isFinite(startAt) && Date.now() < startAt;
      let seat, previous, descriptor, ticketKind;
      const ticketChanged = new Error('Ticket changed');
      try {
        writeTogether(db, () => {
          // Re-entry: the spent row makes room for the new entry, and comes back if that is not saved.
          if (already && canReenter) db.prepare('DELETE FROM tourney_regs WHERE tournament_id = ? AND user_id = ?').run(id, u.id);
          registerTournamentEntry(u.id, t, randomUUID(), ticket => {
            // Still inside walletWrite. Expiry during checkout must roll back a wallet debit.
            if (expected !== null && (!ticket || String(ticket.id) !== expected)) throw ticketChanged;
            ticketKind = ticket?.kind;
            if (!room) return;
            // SQLite rolls the receipt back on failure; keep a recovery point for
            // the in-memory seat mutation too, using the same void-hand restart rule.
            previous = room.snapshot({voidLiveHands:true});
            descriptor = {...room.tournament};
            if (bountyMode(t)) {
              const slot = db.prepare('SELECT entry_count FROM tourney_award_entries WHERE tournament_id=? AND user_id=?').get(id,u.id);
              bounties.enter(t,u.id,slot.entry_count);
            }
            seat = seatLateRegistrant(id, u, { startStacks });
          });
        });
      } catch (error) {
        if (error === ticketChanged) return changed();
        if (previous && room.tableOf(u.id)) {
          room.dispose({force:true});
          Object.assign(room.tournament, descriptor);
          room.restore(previous);
        }
        throw error;
      }
      if (t.payout_curve === 'gg' || reentryMax !== 0 || t.bubble_protection || t.early_bird_pct) {
        upsertReentryRecord(db, id, u.id, { earlyBird, startStacks });
      }
      if (liveRoom) {
        const refreshed = db.prepare('SELECT * FROM tournaments WHERE id = ?').get(id);
        if (refreshed) {
          liveRoom.tournament.entrants = Number(refreshed.entrants) || liveRoom.tournament.entrants;
          liveRoom.tournament.prizePool = tournamentPrizePool(refreshed);
        }
      }
      if (seat) notifyTournamentStarted(t, u.id, seat.tableId, seat.index);
      setMissionDone(u.id, 'daily-tourney');
      return json(res, 200, { ok: true, reentry: !!canReenter, ticketKind });
    }

    if (p.startsWith('/api/tournaments/') && p.endsWith('/deal') && (req.method === 'GET' || req.method === 'POST')) {
      const u = requireUser(req, res); if (!u) return;
      const id = p.split('/')[3];
      // The proposal names the finalists, their stacks and their shares: a private event shows
      // it to the same people as its other details.
      if (!canViewTournament(id, u.id)) return json(res, 404, { error: 'not found' });
      const room = TOURNAMENT_ROOMS.get(id);
      if (!room || room.winner) return json(res, 409, { error: 'Tournament room unavailable' });
      if (req.method === 'GET') {
        return json(res, 200, { ok: true, deal: room.tournament.dealState || null });
      }
      const body = await readBody(req);
      let result;
      if (body?.action === 'request' || body?.action === 'withdraw') {
        result = room.toggleDealOptIn(u.id, body.action === 'request');
      } else if (body?.action === 'accept' || body?.action === 'reject') {
        result = room.respondDeal(u.id, body.action === 'accept');
      } else {
        return json(res, 400, { error: 'Unknown deal action' });
      }
      if (!result.ok) return json(res, 409, { error: result.error });
      scheduleTournamentRoomSave(room);
      return json(res, 200, result);
    }

    if (p.startsWith('/api/tournaments/') && p.endsWith('/rebuy') && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const id = p.split('/')[3];
      const body = await readBody(req);
      // One decision, one purchase: a retry or a second tab answering the same offer sends the
      // same key and gets the first result back, even once the room has moved on or finished.
      const rebuyRef = idempotentReference(req, body, `tourney-rebuy:${id}`);
      const rebuyReceipt = reloadReceipt(u.id, rebuyRef);
      if (rebuyReceipt) return json(res, 200, { ok: true, duplicate: true, ...rebuyReceipt });
      const t = db.prepare('SELECT * FROM tournaments WHERE id = ?').get(id);
      const room = TOURNAMENT_ROOMS.get(id);
      if (!t || !room || room.winner) return json(res, 404, { error: 'Tournament not running' });
      if (!t.rebuy_max || !usesGgReloadControls(t)) return json(res, 400, { error: 'Rebuys are not enabled for this tournament' });
      const table = room.tableOf(u.id);
      const seat = table?.seatOf(u.id);
      const offerKey = body?.idempotencyKey;
      if (seat?.player?.rebuyDeclined || (typeof offerKey === 'string' && offerKey.startsWith('bust-') &&
          (!seat?.player?.rebuyPrompted || offerKey !== 'bust-' + seat.player.rebuyOfferUntil))) {
        return json(res, 409, { error: 'Rebuy offer is no longer current' });
      }
      // The client closes the prompt at the deadline itself, so the deadline is already past.
      if (seat?.player && (Number(seat.player.stack) || 0) <= 0 && seat.player.rebuyOfferUntil > 0 && Date.now() >= seat.player.rebuyOfferUntil) {
        return json(res, 409, { error: 'The time to rebuy has run out' });
      }
      if (!table || !seat?.player) return json(res, 400, { error: 'You must be seated to rebuy' });
      if (room.dealLocksPool()) return json(res, 409, { error: 'Rebuys are closed while a deal is proposed or agreed' });
      // Read the blind level now: the room's rebuyOpen flag is refreshed only by the two-second
      // sweep, which sold a rebuy just after the period had closed.
      if (room.syncLevel() > (Number(t.rebuy_until_level) || 6)) {
        return json(res, 409, { error: 'Rebuy period has closed' });
      }
      if ((Number(seat.player.stack) || 0) + (Number(seat.player.pendingChips) || 0) > Number(t.starting_stack || 10_000)) {
        return json(res, 409, { error: 'Stack must be at or below the starting stack to rebuy' });
      }
      if (t.rebuy_max > 0 && (seat.player.rebuysUsed || 0) >= t.rebuy_max) {
        return json(res, 409, { error: `Maximum of ${t.rebuy_max} rebuys reached` });
      }
      const cost = Number(t.rebuy_cost) || Number(t.buyin) || 0;
      const rebuyFee = t.chip_economy ? Math.max(0, Number(t.fee) || 0) : 0;
      const chips = Number(t.rebuy_chips) || Number(t.starting_stack) || 10_000;
      const cur = usesFormatPlayWallet(t) ? 'PLAY' : 'USD';
      if (t.chip_economy) {
        if (organizerChips.balance(t.owner_id, u.id) < cost + rebuyFee) return json(res, 400, { error: 'Not enough Cash Chips for this rebuy ticket' });
      } else if (u.balance < cost * (cur === 'PLAY' ? 100 : 1)) {
        return json(res, 400, { error: 'Insufficient balance' });
      }
      const bustedBeforeRebuy = (Number(seat.player.stack) || 0) === 0;
      // The chips, the charge, the pool and the saved room are one unit: a stop in between left
      // a player charged for chips the restored room did not hold.
      let applied;
      try {
        applied = commitReload(db, {
          player: seat.player, room,
          apply: () => table.applyTournamentRebuy(u.id, chips, { emit: false }),
          charge: (result) => {
            // The balance is checked here, under the purchase's write lock, not from the user
            // row read before the request body arrived.
            if (t.chip_economy) {
              const reload = organizerChipEvents.purchaseReloadTicket({
                organizerId: t.owner_id, tournamentId: id, userId: u.id, kind: 'rebuy',
                buyin: cost, fee: rebuyFee, startingStack: chips, idempotencyKey: rebuyRef,
              });
              if (process.env.GGPOKER_TOURNAMENT_PLAYER_METERING !== 'off' && usageBilling && t.private && t.owner_id && !t.play_money) {
                organizerBilling.chargeTournamentEntry({ userId: t.owner_id, tournamentId: id, entryKey: rebuyRef, totalEntriesSoFar: reload.entrants });
              }
            } else if (cost > 0) {
              addTransaction(u.id, 'tourney_rebuy', -cost, `Rebuy: ${t.name}`, cur, { tournamentId: id, reference: rebuyRef, requiredFunds: cost });
            }
            db.prepare('UPDATE tournaments SET extra_prize_pool = COALESCE(extra_prize_pool, 0) + ? WHERE id = ?').run(cost, id);
            const refreshed = db.prepare('SELECT * FROM tournaments WHERE id = ?').get(id);
            room.tournament.prizePool = refreshed ? tournamentPrizePool(refreshed) : (Number(room.tournament.prizePool) || 0) + cost;
            db.prepare('UPDATE tournament_reentries SET rebuys = rebuys + 1 WHERE tournament_id = ? AND user_id = ?').run(id, u.id);
            saveReloadReceipt(u.id, rebuyRef, { stack: result.stack, rebuysUsed: result.rebuysUsed, prizePool: room.tournament.prizePool });
          },
          save: () => ROOM_OWNER.save(room, { voidLiveHands: true, forReload: true }).ok,
        });
      } catch (error) {
        broadcastState(table);
        return json(res, error.status || 500, { error: error.status ? error.message : 'The rebuy could not be completed. Nothing was charged.' });
      }
      if (!applied.ok) return json(res, 409, { error: applied.error });
      const { event: rebuyEvent, ...rebuyResult } = applied;
      table.emit(rebuyEvent);
      if (bustedBeforeRebuy) table.clearRebuyHold(u.id);
      broadcastState(table);
      return json(res, 200, { ok: true, ...rebuyResult, prizePool: room.tournament.prizePool });
    }

    if (p.startsWith('/api/tournaments/') && p.endsWith('/rebuy/decline') && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const id = p.split('/')[3];
      const body = await readBody(req);
      const room = TOURNAMENT_ROOMS.get(id);
      const table = room?.tableOf(u.id);
      const player = table?.seatOf(u.id)?.player;
      const deadline = Number(body?.offerUntil);
      if (!room || !table || !player || !Number.isFinite(deadline) || deadline <= 0 || Number(player.rebuyOfferUntil) !== deadline) {
        return json(res, 409, { error: 'Rebuy offer is no longer current' });
      }
      if (player.rebuyDeclined) return json(res, 200, { ok: true, duplicate: true });
      if (!player.rebuyPrompted || Date.now() >= deadline) return json(res, 409, { error: 'Rebuy offer expired' });
      const { nextHandAt, rebuyHoldUntil } = table;
      table.declineRebuy(u.id);
      if (!saveTournamentRoom(room, { voidLiveHands: true, forReload: true }).ok) {
        Object.assign(table, { nextHandAt, rebuyHoldUntil });
        Object.assign(player, { rebuyPrompted: true, rebuyDeclined: false, rebuyOfferUntil: deadline });
        return json(res, 503, { error: 'Could not save your decision. Please try again.' });
      }
      broadcastState(table);
      return json(res, 200, { ok: true, offerUntil: deadline });
    }

    if (p.startsWith('/api/tournaments/') && p.endsWith('/addon') && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const id = p.split('/')[3];
      const addonRef = idempotentReference(req, await readBody(req), `tourney-addon:${id}`);
      const addonReceipt = reloadReceipt(u.id, addonRef);
      if (addonReceipt) return json(res, 200, { ok: true, duplicate: true, ...addonReceipt });
      const t = db.prepare('SELECT * FROM tournaments WHERE id = ?').get(id);
      const room = TOURNAMENT_ROOMS.get(id);
      if (!t || !room || room.winner) return json(res, 404, { error: 'Tournament not running' });
      if (!(Number(t.addon_chips) > 0) || !usesGgReloadControls(t)) return json(res, 400, { error: 'Add-on is not enabled for this tournament' });
      if (!addonPurchasable(room.tournament)) return json(res, 409, { error: 'Add-on is only available during the add-on break' });
      const table = room.tableOf(u.id);
      const addonSeat = table?.seatOf(u.id);
      if (!addonSeat?.player) return json(res, 400, { error: 'You must be seated to take the add-on' });
      if (room.dealLocksPool()) return json(res, 409, { error: 'The add-on is closed while a deal is proposed or agreed' });
      // The add-on is for players still in the event. A seat that lost its last chips in the hand
      // just finished is out; it only waits for the post-hand tick.
      if ((Number(addonSeat.player.stack) || 0) + (Number(addonSeat.player.pendingChips) || 0) <= 0) {
        return json(res, 409, { error: 'The add-on is for players who still have chips' });
      }
      const addonPool = Number(t.addon_cost) > 0 ? Number(t.addon_cost) : (t.chip_economy ? (Number(t.buyin) || 0) : 0);
      const addonFee = Number(t.addon_fee) || 0;
      const cost = addonPool + addonFee;
      const cur = usesFormatPlayWallet(t) ? 'PLAY' : 'USD';
      if (t.chip_economy) {
        if (organizerChips.balance(t.owner_id, u.id) < cost) return json(res, 400, { error: 'Not enough Cash Chips for this add-on ticket' });
      } else if (u.balance < cost * (cur === 'PLAY' ? 100 : 1)) {
        return json(res, 400, { error: 'Insufficient balance' });
      }
      // One unit, as for a rebuy: no charge without the chips in the saved room, and no chips
      // (or a second add-on after a restart) without the charge.
      let applied;
      try {
        applied = commitReload(db, {
          player: addonSeat.player, room,
          apply: () => table.applyTournamentAddon(u.id, Number(t.addon_chips), { emit: false }),
          charge: (result) => {
            if (t.chip_economy) {
              organizerChipEvents.purchaseReloadTicket({
                organizerId: t.owner_id, tournamentId: id, userId: u.id, kind: 'addon',
                buyin: addonPool, fee: addonFee, startingStack: Number(t.addon_chips) || Number(t.starting_stack) || 10_000, idempotencyKey: addonRef,
              });
            } else if (cost > 0) {
              addTransaction(u.id, 'tourney_addon', -cost, `Add-on: ${t.name}`, cur, { tournamentId: id, reference: addonRef, requiredFunds: cost });
            }
            db.prepare('UPDATE tournaments SET extra_prize_pool = COALESCE(extra_prize_pool, 0) + ? WHERE id = ?').run(addonPool, id);
            const refreshed = db.prepare('SELECT * FROM tournaments WHERE id = ?').get(id);
            room.tournament.prizePool = refreshed ? tournamentPrizePool(refreshed) : (Number(room.tournament.prizePool) || 0) + addonPool;
            db.prepare('UPDATE tournament_reentries SET addon = 1 WHERE tournament_id = ? AND user_id = ?').run(id, u.id);
            saveReloadReceipt(u.id, addonRef, { stack: result.stack, prizePool: room.tournament.prizePool });
          },
          save: () => ROOM_OWNER.save(room, { voidLiveHands: true, forReload: true }).ok,
        });
      } catch (error) {
        broadcastState(table);
        return json(res, error.status || 500, { error: error.status ? error.message : 'The add-on could not be completed. Nothing was charged.' });
      }
      if (!applied.ok) return json(res, 409, { error: applied.error });
      const { event: addonEvent, ...addonResult } = applied;
      table.emit(addonEvent);
      broadcastState(table);
      return json(res, 200, { ok: true, ...addonResult, prizePool: room.tournament.prizePool });
    }

    if (p.startsWith('/api/tournaments/') && p.endsWith('/add-stack') && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const id = p.split('/')[3];
      const t = db.prepare('SELECT * FROM tournaments WHERE id = ?').get(id);
      const room = TOURNAMENT_ROOMS.get(id);
      if (!t || !room || room.winner) return json(res, 404, { error: 'Tournament not running' });
      const table = room.tableOf(u.id);
      if (!table?.seatOf(u.id)) return json(res, 400, { error: 'You must be seated to add a reserve stack' });
      const body = await readBody(req);
      const count = Math.max(1, Math.floor(Number(body?.count) || 1));
      const applied = table.applyReserveStack(u.id, Number(t.starting_stack) || 10_000, count);
      if (!applied.ok) return json(res, 409, { error: applied.error });
      broadcastState(table);
      scheduleTournamentRoomSave(room);
      return json(res, 200, applied);
    }

    if (p.startsWith('/api/tournaments/') && p.endsWith('/pick-seat') && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const id = p.split('/')[3];
      const room = TOURNAMENT_ROOMS.get(id);
      if (!room || room.winner) return json(res, 404, { error: 'Tournament not running' });
      const body = await readBody(req);
      const seatIndex = Number(body?.seat);
      if (!Number.isInteger(seatIndex) || seatIndex < 0) return json(res, 400, { error: 'Invalid seat index' });
      const resPick = room.pickFinalTableSeat(u.id, seatIndex);
      if (!resPick.ok) return json(res, 409, { error: resPick.error });
      scheduleTournamentRoomSave(room);
      return json(res, 200, resPick);
    }

    if (p.startsWith('/api/admin/tournaments/') && p.endsWith('/cancel') && req.method === 'POST') {
      if (!requireAdmin(req, res)) return;
      const id = decodeURIComponent(p.slice('/api/admin/tournaments/'.length, -'/cancel'.length));
      const reviewed = await readBody(req);
      const reviewedStart = reviewed?.startAt, reviewedRun = reviewed?.run;
      // The body arrives when its sender chooses. The authority that counts is the one held now, when the
      // cancel is decided: a session signed out or demoted while the body was on its way cancels nothing.
      const admin = requireAdmin(req, res); if (!admin) return;
      const t = db.prepare('SELECT * FROM tournaments WHERE id = ?').get(id);
      if (!t) return json(res, 404, { error: 'not found' });
      // The Admin page names the run it showed. A house event comes back to registration under the same id
      // with a new start time, and a finished event can be opened again with the start time it had; a cancel
      // refunds whoever is entered now: never the run after the one reviewed. A caller that names no run is
      // answered as before.
      if ((reviewedStart != null && String(reviewedStart) !== String(t.start_at)) || (reviewedRun != null && String(reviewedRun) !== t.run_id)) {
        return json(res, 409, { error: 'This event has changed since you opened it. Check it again before you cancel.', code: 'event_changed' });
      }
      if (t.status === 'completed') return json(res, 409, { error: 'Tournament already completed' });
      const problem = finalCancellationProblem(t);
      if (problem) return json(res, 409, { error: problem });
      // Cash Chip events are backed by organizer tickets; refunding them through the wallet
      // would leave the tickets locked and create an unrelated credit.
      if (t.chip_economy) {
        if (t.status !== 'registering') return json(res, 409, { error: 'A started Cash Chip event is settled through its organizer workflow or the paused-event resolve' });
        // Same refund as the organizer's own delete: every issued or redeemed ticket goes back to its holder.
        const { refunded } = organizerChipEvents.cancelEvent({ organizerId: t.owner_id, tournamentId: id });
        disposeTournamentRoom(id, { force: true });
        db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(admin.login, 'admin_cancel_chip_tournament', JSON.stringify({ id, refunded }));
        return json(res, 200, { ok: true, refunded });
      }
      const cur = usesFormatPlayWallet(t) ? 'PLAY' : 'USD';
      const room = TOURNAMENT_ROOMS.get(id);
      const running = t.status !== 'registering' && !!room;
      let refunds = [];
      let ownRefunds = 0;
      let dealAwards = [];
      if (running) {
        // No new hand from here on. A flight that has finished its hand runs its post-hand tick
        // now, so a knockout is ranked and its bounty paid instead of vanishing with the room.
        // A hand still in play is void: its players are refunded on their stacks at its start.
        settleFinishedHands(room);
        // That tick can end the event: the last hand's knockout leaves a champion, who is paid in
        // full. There is then nothing left to cancel or refund.
        if (room.winner || db.prepare('SELECT status FROM tournaments WHERE id = ?').get(id)?.status === 'completed') {
          return json(res, 409, { error: 'The tournament finished while its last hand settled; nothing was cancelled' });
        }
        // Re-entry, rebuy and add-on events record an in-the-money finish without paying it until
        // the end. Pay those finishers now, so the refund below subtracts money really paid.
        settleDeferredPrizes(t, room);
        // A deal by table vote that every finalist accepted is paid before the refund is worked
        // out; one still being voted on is dropped.
        if (room.deal?.status === 'settling') room.settleDeal();
        if (room.deal?.status === 'voting') room.changeDeal(null, false);
      }
      const survivors = () => room.alivePlayers().filter((pl) => typeof pl.id === 'number' && pl.id > 0).map((pl) => {
        const table = LIVE_TABLES.get(pl.tableId)?.table;
        const atHandStart = table?.handInProgress() ? Number(table.handStartStack?.[pl.id]) : NaN;
        return Number.isFinite(atHandStart) ? { ...pl, stack: atHandStart } : pl;
      }).filter((pl) => pl.stack > 0);
      if (t.payout_curve !== 'gg') {
        // An older format keeps its own cancellation, the one deleting the event uses: every
        // unspent buy-in and reload goes back and the bounty ledger is settled. The GG refund
        // schedule reads neither the reload pool nor that ledger, so it left paid rebuys and
        // bounty balances out of the refunds.
        if (running) {
          // What a final-table deal fixed is settled first: the reserve of a deal by table vote,
          // or the awards agreed through the tournament controls, paid as prizes so the entry
          // refund below does not also hand those finalists their buy-in back.
          const settlement = legacyDealSettlement({ survivors: survivors(), tableDeal: room.deal, mttDeal: room.mttDeal });
          for (const prize of settlement.prizes) {
            recordTournamentPrize(prize.id, id, 'tourney_payout', prize.amount, `${t.name} — ICM deal`, dealCancelReference(t, prize.id));
          }
          refunds = settlement.refunds;
          dealAwards = settlement.prizes;
        }
        ownRefunds = refundCancelledTournament(db.prepare('SELECT * FROM tournaments WHERE id = ?').get(id), `Cancelled: ${t.name}`);
      } else if (!running) {
        const regs = db.prepare('SELECT r.user_id AS id, u.nick FROM tourney_regs r JOIN users u ON u.id = r.user_id WHERE r.tournament_id = ?').all(id);
        refunds = computeCancellationRefunds({ phase: 'before_start', survivors: regs, buyinPerPlayer: t.buyin, feePerPlayer: t.fee });
      } else {
        refunds = runningCancellationRefunds({
          survivors: survivors(), payouts: room.payouts(), finished: room.finished || [], fee: t.fee,
          poolFor: (inTheMoney) => ggPrizePool(t, { dropGuarantee: !inTheMoney }),
          tableDeal: room.deal, mttDeal: room.mttDeal,
        });
        // Funded Mystery envelopes nobody has drawn, and what Ocean KO knockouts left in the reserve.
        refunds = shareUnpaidBounty(refunds, undrawnMysteryBounty(room.tournament) + Math.max(0, Number(room.tournament.oceanKoReserve) || 0));
      }
      // The refunds, the registrations, the phase entries and the event's status change together
      // or not at all, and each refund is keyed to this run: a cancellation that failed part-way
      // and is tried again pays nobody twice. The key is the run's own name, not its start time: an
      // event opened again with the same start is another run, and its entrants are owed their own refund.
      commitCancellation(db, {
        tournamentId: id, run: t.run_id || t.start_at || '', refunds,
        credit: (r, reference) => addTransactionEx(r.id, 'tourney_cancel_refund', r.totalRefund, `Cancelled: ${t.name}`, cur,
          { tournamentId: id, reference, onDuplicate: 'skip' }),
        finish: () => {
          for (const flight of room?.flights ?? []) {
            // Private registrations disappear on refund. Retain only the seat ids
            // needed to return a generic cancellation notice for this flight.
            const table = LIVE_TABLES.get(flight.id)?.table;
            const seats = t.private && table ? table.occupiedSeats().map(s => s.player.id) : [];
            db.prepare('INSERT OR REPLACE INTO cancelled_flights(table_id,tournament_id,run_id,former_seats) VALUES(?,?,?,?)')
              .run(flight.id, id, t.run_id, JSON.stringify(seats));
          }
          db.prepare('DELETE FROM tourney_regs WHERE tournament_id = ?').run(id);
          // A cancelled final has settled with its qualifiers; what it took is not left for the next.
          if (running && t.phase_type === 'final' && t.phase_group) releasePhaseEntries(db, t.phase_group, phaseRunKey(t));
          // A started event keeps its fee, also when its room is gone.
          if (t.status === 'registering') refundSetupFee(t);
          db.prepare("UPDATE tournaments SET status='completed', enabled=0 WHERE id=?").run(id);
        },
      });
      // Only now is the room let go: until the cancellation is written, a retry still finds it.
      for (const flight of room?.flights ?? []) {
        const notice = JSON.stringify({ type: 'tournament_cancelled', tableId: flight.id });
        for (const client of LIVE_TABLES.get(flight.id)?.clients ?? []) {
          if (client.readyState === 1) client.send(notice);
        }
      }
      if (room) disposeTournamentRoom(id, { force: true });
      return json(res, 200, { ok: true, refunded: refunds.length + ownRefunds, refunds, ...(dealAwards.length ? { dealAwards } : {}) });
    }

    if(p.startsWith('/api/tournaments/')&&p.endsWith('/go-deal')){
      const u=requireUser(req,res);if(!u)return;
      const id=p.split('/')[3], body=req.method==='POST'?await readBody(req):null;
      const room=TOURNAMENT_ROOMS.get(id),deal=room?.goDeal;
      if(!deal || !room.finalTable || !room.tournament.flipGoFinal || room.winner)return json(res,409,{error:'Go final table unavailable'});
      const players=room.alivePlayers(),ids=players.map(p=>p.id);
      if(!ids.includes(u.id))return json(res,403,{error:'Only remaining finalists may negotiate'});
      try{
        if(req.method==='POST'){
          if(body.action==='request'||body.action==='withdraw')deal.interest(u.id,body.action==='request',ids);
          else if(body.action==='accept'||body.action==='reject')deal.vote(u.id,body.offerId,body.action==='accept',players,Date.now(),o=>settleGoDeal(id,o));
          else return json(res,400,{error:'Unknown deal action'});
          if((body.action==='accept'||body.action==='reject') && !deal.offer)room.tableOf(u.id)?.maybeStart();
        }else if(req.method!=='GET')return json(res,405,{error:'Method not allowed'});
        return json(res,200,{interested:deal.interested.has(u.id),accepted:deal.accepted.has(u.id),offer:deal.offer,completed:deal.completed});
      }catch(e){return json(res,409,{error:e.message})}
    }
    if(p.startsWith('/api/tournaments/')&&p.endsWith('/flip-stage')){
      const u=requireUser(req,res);if(!u)return;
      const id=p.split('/')[3];
      if(!db.prepare('SELECT 1 FROM tourney_regs WHERE tournament_id=? AND user_id=?').get(id,u.id))return json(res,403,{error:'Not registered'});
      if(req.method==='GET')return json(res,200,flipEvents.view(id,u.id));
      if(req.method==='POST'){try{return json(res,200,flipEvents.discard(id,u.id,await readBody(req)))}catch(e){return json(res,409,{error:e.message})}}
      return json(res,405,{error:'Method not allowed'});
    }
    if (p.startsWith('/api/tournaments/') && p.endsWith('/play') && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const id = p.split('/')[3];
      const t = db.prepare('SELECT * FROM tournaments WHERE id = ?').get(id);
      if (!t) return json(res, 404, { error: 'not found' });
      if (t.chip_economy && t.status === 'registering' && Date.parse(t.start_at) > Date.now()) return json(res, 409, { error: 'This Cash Chip tournament starts at its scheduled time.' });
      const reg = db.prepare('SELECT 1 FROM tourney_regs WHERE tournament_id = ? AND user_id = ?').get(id, u.id);
      if(t.id.startsWith('play-rotation-') && t.status==='registering')return json(res,409,{error:'This event starts at its scheduled time'});
      if(isMysteryBattle(t)&&t.status==='registering')return json(res,409,{error:'Waiting for 18 players'});
      if(isFlipGo(t)){
        if(!reg)return json(res,403,{error:'Register before the Flip starts'});
        if(t.status==='registering')return json(res,409,{error:'Waiting for the scheduled Flip Stage'});
        if(t.status==='completed')return json(res,409,{error:'This event has finished'});
        if(flipEvents.view(id,u.id).stage!=='go')return json(res,200,{flipStage:true});
      }
      const room = ensureTournamentRoom(t);
      const seated = room.tableOf(u.id);
      if (t.status === 'completed' && !seated) {
        disposeTournamentRoom(id, { force: true });
        return json(res, 400, { error: 'This tournament has finished' });
      }
      if (isShortDeckBounty(t) && t.status==='registering' && (Date.now()<Date.parse(t.start_at) || t.entrants<3)) return json(res,409,{error:'Starts at the scheduled time with at least three entries'});
      // Already in the event (including the winner back on their table).
      if (seated) {
        return json(res, 200, { ok: true, tableId: seated.cfg.id, tableIndex: room.flightIndexOf(seated.cfg.id) });
      }
      // One registration buys exactly one stack; it is consumed when the player busts, leaves or wins.
      let qualifiedPhaseEntry = null;
      if (t.phase_type === 'final' && t.phase_group) {
        if (room.isFinished(u.id)) {
          return json(res, 400, { error: 'Your Final Phase entry has already finished' });
        }
        const qualifiers = loadResolvedPhaseQualifiers(db, t.phase_group, t.day1_carry_mode || 'best', t.status === 'running' ? phaseRunKey(t) : null);
        qualifiedPhaseEntry = qualifiers.find((q) => q.userId === u.id) || null;
        if (!qualifiedPhaseEntry && !seated) {
          return json(res, 403, { error: 'You must qualify from a Day 1 flight to play the Final Phase' });
        }
      }
      if (!reg && !seated && !qualifiedPhaseEntry) return json(res, 400, { error: 'Register first' });
      // A demo event starts on its schedule, when the keeper seats its bots.
      if (isShowcaseId(t.id) && t.status === 'registering') return json(res, 409, { error: 'This demo tournament starts at its scheduled time.' });
      // An event starts at its scheduled time, never because one registrant opened it.
      if (t.status === 'registering' && Date.parse(t.start_at) > Date.now()) return json(res, 409, { error: 'This tournament starts at its scheduled time.' });
      if (t.status === 'registering' && waitingForFlights(t)) return json(res, 409, { error: 'Waiting for all Day 1 flights to finish.' });
      // A due event that the scheduler has not flipped yet starts now and seats the whole field.
      if (startTournament(t)) {
        const own = room.tableOf(u.id);
        if (own) return json(res, 200, { ok: true, tableId: own.cfg.id, tableIndex: room.flightIndexOf(own.cfg.id) });
        // The start seats every registrant. One it could not seat (the field was full, or the
        // player is already at four tables) had the entry refunded and holds no seat to claim.
        if (!qualifiedPhaseEntry) {
          const atLimit = countUserLiveTournamentSeats(TOURNAMENT_ROOMS, LIVE_TABLES, u.id) >= MAX_CONCURRENT_TOURNAMENT_TABLES;
          return json(res, 409, { error: atLimit
            ? `You are already playing ${MAX_CONCURRENT_TOURNAMENT_TABLES} tournament tables; your entry was refunded.`
            : 'No seat was available at the start; your entry was refunded.' });
        }
      }
      if (t.chip_economy) return json(res, 409, { error: 'No active tournament seat. The event may require reconciliation.' });
      // Below its minimum field the event was cancelled (or moved to tomorrow) and refunded.
      if (db.prepare('SELECT status FROM tournaments WHERE id=?').get(id)?.status !== 'running') {
        return json(res, 400, { error: 'This tournament did not reach its minimum field; your entry was refunded.' });
      }
      // A paid registrant gets an additional seat; existing bot competitors keep
      // their accumulated stacks, just like every other tournament entrant.
      const playStack = qualifiedPhaseEntry ? qualifiedPhaseEntry.stack : t.starting_stack;
      const result = isShortDeckBounty(t)
        ? room.allocate(u, playStack, { preserveBots: true }).response
        : room.seat(
          { id: u.id, nick: u.nick, avatar: u.avatar, ...(qualifiedPhaseEntry ? { bounty: qualifiedPhaseEntry.bounty } : {}) },
          { stack: playStack, fillBots: false, preserveBots: true },
        );
      if (!result.ok) return json(res, 400, { error: result.error });
      const table = getLiveTable(result.tableId);
      if (!table) return json(res, 500, { error: 'cannot create table' });
      table.maybeStart();
      const entry = LIVE_TABLES.get(result.tableId);
      if (entry) broadcastState(table);
      scheduleTournamentRoomSave(room);
      return json(res, 200, { ok: true, tableId: result.tableId, tableIndex: result.index });
    }

    if (p.startsWith('/api/tournaments/') && p.endsWith('/unregister') && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const id = p.split('/')[3];
      const t = db.prepare('SELECT * FROM tournaments WHERE id = ?').get(id);
      const already = db.prepare('SELECT entry_id FROM tourney_regs WHERE tournament_id = ? AND user_id = ?').get(id, u.id);
      if (!already || !t) return json(res, 400, { error: 'Not registered' });
      if (t.status !== 'registering') return json(res, 400, { error: 'Unregistration is closed' });
      if(String(already.entry_id||'').startsWith('satellite:'))return json(res,409,{error:'Satellite qualification is a reserved target seat and cannot be exchanged for chips or cancelled.'});
      const reentryMeta = getReentryRecord(db, id, u.id);
      const unregCheck = canUnregisterEntry({ tournament: t, entry: { locked: !!reentryMeta?.locked } });
      if (!unregCheck.ok) return json(res, 409, { error: unregCheck.error });
      if (t.chip_economy) {
        const ticket = db.prepare("SELECT id FROM organizer_chip_tickets WHERE tournament_id=? AND holder_id=? AND state='redeemed'").get(id, u.id);
        if (!ticket) return json(res, 409, { error: 'Matching tournament ticket required.' });
        const left = organizerChipEvents.unregisterTicket({ userId: u.id, ticketId: ticket.id });
        PROP_BETS.withdraw(id, u.id);
        return json(res, 200, { ok: true, ...left });
      }
      if(isFlipGo(t) && db.prepare("SELECT 1 FROM flip_play_entries WHERE tournament_id=? AND user_id=? AND status='paid'").get(id,u.id)){
        // One flight may be refunded on its own; no flight refunds every paid stack.
        const body=await readBody(req);
        if(body?.flight!=null && (!Number.isInteger(body.flight)||body.flight<1||body.flight>8))return json(res,400,{error:'Invalid flight'});
        try{const left=refundFlipPlayEntries(db,id,u.id,body?.flight??null);PROP_BETS.withdraw(id,u.id);return json(res,200,left);}catch(e){return json(res,e.status||400,{error:e.message});}
      }
      if(isFlipGo(t) && t.status!=='registering')return json(res,409,{error:'Flip Stage already started'});
      if (isShortDeckBounty(t)) {
        try { changeEntry(db,t,u.id,{cancel:true}); } catch(e) { return json(res,400,{error:e.message}); }
        PROP_BETS.withdraw(id, u.id);
        return json(res,200,{ok:true});
      }
      // A seated player is in the event on every flight, not just the legacy table.
      const seatedOnFlight = TOURNAMENT_ROOMS.get(id)?.tableOf(u.id);
      if (seatedOnFlight || tournamentTableIds(id, MAX_FLIGHTS).some((tid) => LIVE_TABLES.get(tid)?.table.seatOf(u.id))) {
        return json(res, 400, { error: 'You are already playing this tournament' });
      }
      refundTournamentEntry(u.id, t);
      PROP_BETS.withdraw(id, u.id);
      // The refunded entry no longer counts toward the re-entry cap or the early-bird bonus.
      db.prepare('DELETE FROM tournament_reentries WHERE tournament_id = ? AND user_id = ?').run(id, u.id);
      return json(res, 200, { ok: true });
    }

    // ---------- cashier ----------
    const isoWeekKey = (d = new Date()) => {
      const date = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
      const dayNum = (date.getUTCDay() + 6) % 7;
      date.setUTCDate(date.getUTCDate() - dayNum + 3);
      const firstThursday = new Date(Date.UTC(date.getUTCFullYear(), 0, 4));
      const firstDay = (firstThursday.getUTCDay() + 6) % 7;
      firstThursday.setUTCDate(firstThursday.getUTCDate() - firstDay + 3);
      const week = 1 + Math.round((date - firstThursday) / 604800000);
      return `${date.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
    };
    if (p === '/api/cashier') {
      const u = requireUser(req, res); if (!u) return;
      // Up to 100 of each wallet, so a run of gems or tickets does not push the chips out of the list.
      const tx = newestOfEachWallet(db, u.id);
      const claimed = new Set(db.prepare('SELECT claim_key FROM bonus_claims WHERE user_id = ?').all(u.id).map((r) => r.claim_key));
      const day = new Date().toISOString().slice(0, 10);
      const weekKey = `reload:${isoWeekKey()}`;
      const bonuses = [
        { id: 'welcome', title: 'Welcome bonus', subtitle: 'One-time welcome credit', amount: 100000, claimed: claimed.has('welcome') },
        { id: 'reload', title: 'Weekly reload', subtitle: 'Once per week', amount: 50000, claimed: claimed.has(weekKey) },
        { id: 'daily', title: 'Daily freebie', subtitle: 'Once per day', amount: 1000, claimed: claimed.has(`daily:${day}`) },
      ];
      const depositLimitInfo = { ...depositLimits(getSetting), today: depositedToday(db, u.id) };
      const reload = { ceiling: RELOAD_CEILING, room: reloadRoom(u.balance) };
      return json(res, 200, { user: publicUser(u), transactions: tx, bonuses, depositLimits: depositLimitInfo, reload });
    }

    if (p === '/api/cashier/bonus' && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const body = await readBody(req);
      const id = String(body.id || '');
      const now = new Date();
      const day = now.toISOString().slice(0, 10);
      const weekKey = `reload:${isoWeekKey(now)}`;
      const defs = {
        welcome: { amount: 100000, key: 'welcome', label: 'Welcome bonus' },
        reload: { amount: 50000, key: weekKey, label: 'Weekly reload' },
        daily: { amount: 1000, key: `daily:${day}`, label: 'Daily freebie' },
      };
      const def = defs[id];
      if (!def) return json(res, 400, { error: 'unknown bonus' });
      const info = db.prepare('INSERT OR IGNORE INTO bonus_claims (user_id,claim_key,amount) VALUES (?,?,?)').run(u.id, def.key, def.amount);
      if (info.changes === 0) return json(res, 409, { error: 'Bonus already claimed' });
      try {
        const award = addTransactionEx(u.id, 'bonus', def.amount, def.label, 'USD', { reference: `bonus:${u.id}:${def.key}`, onDuplicate: 'skip' });
        if (!award.applied) { db.prepare('DELETE FROM bonus_claims WHERE user_id = ? AND claim_key = ?').run(u.id, def.key); return json(res, 409, { error: 'Bonus already claimed' }); }
        db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(u.login, 'bonus_claim', def.key);
        return json(res, 200, { ok: true, amount: def.amount, balance: award.balance });
      } catch (err) {
        db.prepare('DELETE FROM bonus_claims WHERE user_id = ? AND claim_key = ?').run(u.id, def.key);
        throw err;
      }
    }

    if (p === '/api/cashier/deposit' && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const body = await readBody(req);
      const amount = toInt(body.amount, { min: 1, max: 100000000 });
      if (amount === null) return json(res, 400, { error: 'Invalid amount' });
      const reference = idempotentReference(req, body, 'cashier:deposit');
      const existing = transactionByReference(u.id, reference);
      if (existing) {
        if (existing.amount !== amount) return json(res, 409, { error: 'Idempotency key reused with a different amount' });
        return json(res, 200, { ok: true, balance: u.balance, replayed: true });
      }
      // Play money is free, so minting is capped per request and per UTC day.
      const limit = checkDeposit({ amount, ...depositLimits(getSetting), today: depositedToday(db, u.id) });
      if (!limit.ok) return json(res, limit.status, { error: limit.error });
      // Free Play Money only reloads up to 10,000; anything above it must be won at the tables.
      const reload = checkReload(amount, db.prepare('SELECT balance FROM users WHERE id = ?').get(u.id).balance); // As it is now that the body is in.
      if (!reload.ok) return json(res, reload.status, { error: reload.error });
      const award = addTransactionEx(u.id, 'deposit', amount, 'Free Play Money top-up', 'USD', reference ? { reference, onDuplicate: 'skip' } : {});
      return json(res, 200, { ok: true, balance: award.balance, replayed: !award.applied });
    }

    // ---------- trophies: bought with Play Money above the 10,000 reload ceiling ----------
    if (p === '/api/trophies') {
      const u = requireUser(req, res); if (!u) return;
      return json(res, 200, {
        trophies: TROPHIES.map((t) => ({ ...t, recipe: forgeRecipe(t.id) })), ceiling: RELOAD_CEILING, funds: trophyFunds(u.balance),
        points: u.trophy_points ?? 0, owned: trophyCase(u.id),
      });
    }

    if (p === '/api/trophies/buy' && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const body = await readBody(req);
      const trophy = trophyById(body.id);
      const check = checkTrophyBuy(trophy, u.balance);
      if (!check.ok) return json(res, check.status, { error: check.error });
      try {
        const result = buyTrophy(u.id, trophy, RELOAD_CEILING);
        return json(res, 200, { ok: true, trophy, balance: result.balance, points: result.trophyPoints, owned: trophyCase(u.id) });
      } catch (err) {
        if (err?.status === 400) return json(res, 400, { error: 'Trophies are bought with Play Money above 10,000.' });
        throw err;
      }
    }

    if (p === '/api/trophies/forge' && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const body = await readBody(req);
      const target = trophyById(body.id);
      const check = checkForge(body.id, trophyCase(u.id));
      if (!check.ok) return json(res, check.status, { error: check.error });
      try {
        const points = forgeTrophy(u.id, target, forgeRecipe(target.id));
        return json(res, 200, { ok: true, trophy: target, points, owned: trophyCase(u.id) });
      } catch (err) {
        if (err?.status === 400) return json(res, 400, { error: err.message });
        throw err;
      }
    }

    if (p === '/api/cashier/withdraw' && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      return json(res, 409, { error: 'Play Money has no cash value and cannot be withdrawn.' });
    }

    // ---------- hand history ----------
    if (p === '/api/hands') {
      const u = requireUser(req, res); if (!u) return;
      // Only hands the player sat in, and only the cards they were entitled to see.
      return json(res, 200, { hands: handHistory.listForPlayer(u.id, HAND_HISTORY_LIMIT) });
    }
    // The hands of the player's current session at one open table; `after` asks for newer ones only.
    if (p === '/api/hands/session') {
      const u = requireUser(req, res); if (!u) return;
      const table = LIVE_TABLES.get(String(url.searchParams.get('table') || ''))?.table;
      if (!table) return json(res, 404, { error: 'Table not found' });
      const after = Math.max(0, toInt(url.searchParams.get('after')) || 0);
      const { id: tableId, tournamentId, game, bb } = table.cfg;
      return json(res, 200, { hands: sessionHands({ tableId, tournamentId, game, bb }, u.id, { after }), gapMs: tournamentId ? null : SESSION_GAP_MS });
    }
    const hiddenMatch = p.match(/^\/api\/hands\/(\d+)\/hidden$/);
    if (hiddenMatch && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const body = await readBody(req);
      if (typeof body.hidden !== 'boolean') return json(res, 400, { error: 'hidden must be true or false' });
      if (!handHistory.setHidden(u.id, Number(hiddenMatch[1]), body.hidden)) return json(res, 404, { error: 'Hand not found' });
      return json(res, 200, { ok: true, hidden: body.hidden });
    }

    // ---------- missions / rewards ----------
    if (p === '/api/missions') {
      const u = requireUser(req, res); if (!u) return;
      const defs = db.prepare('SELECT * FROM missions WHERE active = 1 ORDER BY sort').all();
      const claims = db.prepare("SELECT * FROM player_claims WHERE user_id = ? AND kind = 'mission'").all(u.id);
      const byId = new Map(claims.map((c) => [c.period_key, c]));
      return json(res, 200, { missions: defs.map((m) => {
        const c = byId.get(missionPeriodKey(m.id));
        return { ...m, progress: c?.progress || 0, claimed: c?.claimed || 0 };
      }) });
    }

    if (p.startsWith('/api/missions/') && p.endsWith('/claim') && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const id = p.split('/')[3];
      const m = db.prepare('SELECT * FROM missions WHERE id = ?').get(id);
      if (!m) return json(res, 404, { error: 'not found' });
      if (!m.active) return json(res, 409, { error: 'This mission is not running.' });
      const period = missionPeriodKey(id);
      const c = getClaim(u.id, 'mission', period);
      if (c?.claimed) return json(res, 400, { error: 'Already claimed' });
      if (!c || c.progress < m.goal) return json(res, 400, { error: 'Mission not complete' });
      const award = claimReward(u.id, 'mission', period, m.reward, m.reward_kind, `Mission: ${m.title}`);
      if (!award.claimed) return json(res, 400, { error: 'Already claimed' });
      return json(res, 200, { ok: true, balance: award.balance, reward: m.reward, kind: m.reward_kind });
    }

    if (p === '/api/reports' && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const b = await readBody(req);
      const targetId = Number(b.targetId);
      const target = db.prepare('SELECT id,nick FROM users WHERE id = ? AND deleted_at IS NULL').get(targetId);
      if (!target) return json(res, 404, { error: 'Player not found' });
      if (target.id === u.id) return json(res, 400, { error: 'You cannot report yourself' });
      if (!withinLimit(res, reportLimiter, u.id, 'You have sent many reports. Try again in an hour.')) return;
      const reason = String(b.reason || '').trim().slice(0, 60) || 'Other';
      const detail = String(b.detail || '').trim().slice(0, 500);
      const handId = String(b.handId || '').slice(0, 80) || null;
      const info = inAdminTransaction(() => {
        const info = db.prepare('INSERT INTO reports (reporter_id,target_id,reason,detail,hand_id) VALUES (?,?,?,?,?)').run(u.id, target.id, reason, detail, handId);
        db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(u.login, 'report', `target ${target.nick} (${target.id}) — ${reason}`);
        return info;
      });
      return json(res, 200, { ok: true, id: Number(info.lastInsertRowid) });
    }

    if (p === '/api/elo') {
      const u = userByToken(tokenFrom(req));
      const game = eloGame(url.searchParams.get('game') || 'all');
      const selected = url.searchParams.get('game') || 'all';
      const { leaders, rated, rank } = eloLadder(db, { game: selected === 'all' ? null : game, userId: u?.id ?? null });
      const mine = u && selected !== 'all' ? db.prepare('SELECT elo FROM elo_ratings WHERE user_id = ? AND game = ?').get(u.id, game) : null;
      const history = u
        ? (selected === 'all'
          ? db.prepare('SELECT delta, before, after, created_at, game FROM elo_history WHERE user_id = ? ORDER BY id DESC LIMIT 12').all(u.id)
          : db.prepare('SELECT delta, before, after, created_at, game FROM elo_history WHERE user_id = ? AND game = ? ORDER BY id DESC LIMIT 12').all(u.id, game))
        : [];
      const me = u ? { ...publicUser(u), elo: Number(mine?.elo ?? u.elo ?? 1000), rank, history } : null;
      return json(res, 200, { leaders, rated, me, game: selected });
    }

    if (p === '/api/leaderboard') {
      const metric = parseMetric(url.searchParams.get('metric'));
      if (!metric) return json(res, 400, { error: `metric must be one of ${LEADERBOARD_METRICS.join(', ')}` });
      const u = userByToken(tokenFrom(req));
      return json(res, 200, LEADERBOARD.read(metric, u?.id ?? null));
    }

    if (p === '/api/rewards/daily' && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const day = new Date().toISOString().slice(0, 10);
      const already = getClaim(u.id, 'daily', day);
      if (already?.claimed) return json(res, 400, { error: 'Daily freebie already claimed today', amount: already.amount });
      const amount = 500 + randomInt(20) * 250;
      const award = claimReward(u.id, 'daily', day, amount, 'USD', 'Daily freebie');
      if (!award.claimed) return json(res, 400, { error: 'Daily freebie already claimed today', amount: award.amount });
      return json(res, 200, { ok: true, amount: award.amount, balance: award.balance });
    }

    if (p === '/api/rewards/daily') {
      const u = requireUser(req, res); if (!u) return;
      const day = new Date().toISOString().slice(0, 10);
      const already = getClaim(u.id, 'daily', day);
      const spin = getClaim(u.id, 'fishbuffet', day);
      return json(res, 200, {
        claimed: !!already?.claimed, amount: already?.amount || 0,
        wheel: { claimed: !!spin?.claimed, amount: spin?.amount || 0, prizes: WHEEL_PRIZES },
      });
    }

    if (p === '/api/rewards/spin' && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const prizes = WHEEL_PRIZES;
      // One free spin per day: an unlimited wheel was an unlimited source of chips.
      const day = new Date().toISOString().slice(0, 10);
      if (getClaim(u.id, 'fishbuffet', day)?.claimed) return json(res, 400, { error: 'You already used today\'s spin. Come back tomorrow.' });
      const idx = randomInt(prizes.length);
      const amount = prizes[idx];
      const award = claimReward(u.id, 'fishbuffet', day, amount, 'USD', 'Prize Wheel');
      if (!award.claimed) return json(res, 400, { error: 'You already used today\'s spin. Come back tomorrow.' });
      return json(res, 200, { index: idx, amount, prizes, balance: award.balance });
    }


    // ---------- casino games ----------
    if (p === '/api/games/crash' && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const b = await readBody(req);
      const now = Date.now();
      if (b.action === 'start') {
        const bet = Math.round(Number(b.bet));
        const gate = checkCasinoGameAllowed(getSetting, 'crash', bet);
        if (!gate.ok) return json(res, gate.status, { error: gate.error });
        if (!Number.isFinite(bet) || bet < 100 || bet > 500000) return json(res, 400, { error: 'Bet must be between $1 and $5,000' });
        const fresh = db.prepare('SELECT balance FROM users WHERE id = ?').get(u.id);
        if (!fresh || fresh.balance < bet) return json(res, 400, { error: 'Insufficient balance' });
        for (const [id, r] of CRASH_ROUNDS) {
          if (r.userId === u.id && r.status === 'live' && !crashAt(r.point, now - r.startedAt).crashed) return json(res, 409, { error: 'Finish the current round first' });
          if (r.userId === u.id) { closeCrashLoss(r); CRASH_ROUNDS.delete(id); }
        }
        const point = crashPoint(randomInt(1, 2 ** 40 + 1), 2 ** 40);
        const round = { id: randomUUID(), userId: u.id, bet, point, startedAt: now, status: 'live' };
        addTransaction(u.id, 'crash_bet', -bet, `Crash bet ${bet / 100}`, 'USD', { requiredFunds: bet, sessionId: round.id, reference: 'crash:stake:' + round.id });
        CRASH_ROUNDS.set(round.id, round);
        return json(res, 200, { roundId: round.id, startedAt: now, bet, serverNow: now });
      }
      if (b.action === 'status') {
        const r = CRASH_ROUNDS.get(String(b.roundId || ''));
        if (!r || r.userId !== u.id) return json(res, 404, { error: 'Round not found' });
        const elapsed = now - r.startedAt;
        const quote = crashAt(r.point, elapsed);
        if (quote.crashed) closeCrashLoss(r);
        const crashed = r.status === 'crashed';
        return json(res, 200, { roundId: r.id, bet: r.bet, elapsed, multiplier: (r.cashedAt ?? quote.hundredths) / 100, crashed, crash: crashed ? r.point / 100 : null, status: r.status });
      }
      if (b.action === 'cashout') {
        const r = CRASH_ROUNDS.get(String(b.roundId || ''));
        if (!r || r.userId !== u.id) return json(res, 404, { error: 'Round not found' });
        if (r.status === 'cashed') return json(res, 409, { error: 'Round already finished' });
        const elapsed = now - r.startedAt;
        const quote = crashAt(r.point, elapsed);
        if (r.status === 'crashed' || quote.crashed) {
          closeCrashLoss(r);
          return json(res, 200, { ok: true, won: false, crash: r.point / 100, multiplier: r.point / 100 });
        }
        const current = quote.hundredths / 100;
        const payout = Math.floor(r.bet * quote.hundredths / 100);
        addTransaction(u.id, 'crash_win', payout, `Crash cashout ${current.toFixed(2)}x`, 'USD', { sessionId: r.id, reference: 'crash:end:' + r.id });
        r.status = 'cashed';
        r.cashedAt = quote.hundredths;
        return json(res, 200, { ok: true, won: true, multiplier: current, payout, crash: r.point / 100 });
      }
      return json(res, 400, { error: 'Unknown action' });
    }

    if (p === '/api/games/slots' && req.method === 'GET') {
      return json(res, 200, { games: slotCatalog() });
    }

    const paytableMatch = req.method === 'GET' && /^\/api\/games\/slots\/([a-z0-9-]{1,40})\/paytable$/.exec(p);
    if (paytableMatch) {
      const rules = slotRules(paytableMatch[1]);
      return rules ? json(res, 200, rules) : json(res, 404, { error: 'Unknown game' });
    }

    if (p === '/api/games/winners' && req.method === 'GET') {
      const limit = Math.min(20, Math.max(1, Number(url.searchParams.get('limit')) || 8));
      const kinds = ['slots', 'roulette', 'crash_win', 'blackjack'];
      const rows = db.prepare(`
        SELECT t.amount, t.kind, t.memo, t.created_at, u.nick
        FROM transactions t JOIN users u ON u.id = t.user_id
        WHERE t.currency = 'USD' AND t.amount > 0 AND t.created_at >= date('now')
          AND t.kind IN (${kinds.map(() => '?').join(',')})
        ORDER BY t.amount DESC LIMIT ?`).all(...kinds, limit);
      const me = userByToken(tokenFrom(req));
      const mine = me ? db.prepare(`
        SELECT t.amount, t.kind, t.memo, t.created_at, u.nick
        FROM transactions t JOIN users u ON u.id = t.user_id
        WHERE t.user_id = ? AND t.currency = 'USD' AND t.kind = 'slots' AND t.amount > 0
          AND t.created_at >= date('now')
        ORDER BY t.amount DESC LIMIT 1`).get(me.id) || null : null;
      return json(res, 200, { winners: rows, mine, best: slotBestToday(db, slotCatalog()) });
    }

    if (p === '/api/mystery/feed' && req.method === 'GET') {
      const limit = Math.min(30, Math.max(1, Number(url.searchParams.get('limit')) || 20));
      const items = db.prepare(`
        SELECT t.amount, t.memo, t.created_at, t.tournament_id, u.nick,
               tr.name AS tournament, tr.buyin, tr.fee
        FROM transactions t JOIN users u ON u.id = t.user_id
        LEFT JOIN tournaments tr ON tr.id = t.tournament_id
        WHERE t.kind = 'mystery_bounty'
        ORDER BY t.id DESC LIMIT ?`).all(limit);
      const total = db.prepare("SELECT COALESCE(SUM(amount), 0) AS n FROM transactions WHERE kind = 'mystery_bounty'").get().n;
      return json(res, 200, { total, items });
    }

    if (p === '/api/games/slot' && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const body = await readBody(req);
      const bet = parseBet(body.bet);
      const game = slotGame(String(body.game || 'olympus-gold'));
      if (!game) return json(res, 400, { error: 'Unknown game' });
      const gate = checkCasinoGameAllowed(getSetting, 'slots', bet, { slotId: game.id });
      if (!gate.ok) return json(res, gate.status, { error: gate.error });
      if (!game.bets.includes(bet)) return json(res, 400, { error: `Choose a stake: ${game.bets.join(', ')}` });
      if (u.balance < bet) return json(res, 400, { error: 'Insufficient balance' });
      const { grid, lines, win } = spinSlots(bet, undefined, game.id);
      const after = settleWager(u.id, 'slots', bet, win, slotMemo(game.name, win));
      return json(res, 200, { grid, lines, win, bet, game: game.id, balance: after });
    }

    if (p === '/api/games/roulette/history' && req.method === 'GET') {
      const u = requireUser(req, res); if (!u) return;
      return json(res, 200, { spins: listRouletteSpins(db, u.id) });
    }

    if (p === '/api/games/roulette' && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const body = await readBody(req);
      const parsed = parseRouletteBets(body, { minBet: MIN_BET, maxBet: MAX_BET, singleStake: parseBet(body.bet) });
      if (parsed.error) return json(res, 400, { error: parsed.error });
      const { bets, stake } = parsed;
      const gate = checkCasinoGameAllowed(getSetting, 'roulette', stake);
      if (!gate.ok) return json(res, gate.status, { error: gate.error });
      if (u.balance < stake) return json(res, 400, { error: 'Insufficient balance' });
      const number = randomInt(37);
      const { results, payout } = settleRoulette(bets, number);
      const { balance, spin } = settleRouletteSpin(u.id, { number, stake, payout });
      return json(res, 200, { number, red: isRed(number), payout, bet: stake, results, balance, spin });
    }

    if (p === '/api/games/blackjack' && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const body = await readBody(req);
      const action = String(body.action || 'deal');
      if (action === 'deal') {
        if (BJ_HANDS.has(u.id)) return json(res, 400, { error: 'Finish the current hand first' });
        const bet = parseBet(body.bet);
        const gate = checkCasinoGameAllowed(getSetting, 'blackjack', bet);
        if (!gate.ok) return json(res, gate.status, { error: gate.error });
        if (u.balance < bet) return json(res, 400, { error: 'Insufficient balance' });
        const sessionId = randomUUID();
        const after = settleWager(u.id, 'blackjack', bet, 0, 'Blackjack bet', { sessionId, reference: 'bj:stake:' + sessionId });
        const deck = shuffle(makeDeck(false));
        const player = [deck.pop(), deck.pop()];
        const dealer = [deck.pop(), deck.pop()];
        BJ_HANDS.set(u.id, { deck, player, dealer, bet, sessionId });
        return json(res, 200, {
          player: player.map(cardStr), dealer: [cardStr(dealer[0]), '??'],
          playerTotal: blackjackTotal(player), balance: after, bet, blackjack: blackjackTotal(player) === 21,
        });
      }
      const hand = BJ_HANDS.get(u.id);
      if (action === 'state') {
        // Lets the page resume a hand left open by a reload or navigation.
        if (!hand) return json(res, 200, { active: false });
        return json(res, 200, {
          active: true, player: hand.player.map(cardStr), dealer: [cardStr(hand.dealer[0]), '??'],
          playerTotal: blackjackTotal(hand.player), bet: hand.bet,
        });
      }
      if (!hand) return json(res, 400, { error: 'No active hand' });
      // A blackjack is already the best hand: drawing would only throw away its 3 to 2.
      if ((action === 'hit' || action === 'double') && hand.player.length === 2 && blackjackTotal(hand.player) === 21) {
        return json(res, 400, { error: 'You have blackjack. Stand to be paid.' });
      }
      if (action === 'hit') {
        hand.player.push(hand.deck.pop());
        const pv = blackjackTotal(hand.player);
        if (pv > 21) {
          const fresh = addTransaction(u.id, 'blackjack', 0, 'Blackjack bust', 'USD', { sessionId: hand.sessionId, reference: 'bj:end:' + hand.sessionId });
          BJ_HANDS.delete(u.id);
          return json(res, 200, { player: hand.player.map(cardStr), dealer: hand.dealer.map(cardStr), playerTotal: pv, bust: true, result: 'bust', payout: 0, stake: hand.bet, balance: fresh, done: true });
        }
        return json(res, 200, { player: hand.player.map(cardStr), playerTotal: pv, dealer: [cardStr(hand.dealer[0]), '??'], done: false });
      }
      if (action === 'double' && (hand.player.length !== 2 || u.balance < hand.bet)) {
        return json(res, 400, { error: hand.player.length !== 2 ? 'Double is only possible on your first two cards' : 'Insufficient balance' });
      }
      if (action === 'double') {
        const gate = checkCasinoGameAllowed(getSetting, 'blackjack', hand.bet * 2);
        if (!gate.ok) return json(res, gate.status, { error: gate.error });
      }
      if (action === 'stand' || action === 'double') {
        const doubled = action === 'double';
        if (doubled) hand.player.push(hand.deck.pop());
        const settled = settleBlackjack(hand, doubled);
        // The second stake and the payout go in one ledger entry, so a restart still refunds exactly the first stake.
        const { payout, result, playerTotal, dealerTotal } = settled;
        const after = addTransaction(u.id, 'blackjack', payout - settled.extraStake, `Blackjack ${doubled ? 'double ' : ''}${result}`, 'USD', {
          sessionId: hand.sessionId, reference: 'bj:end:' + hand.sessionId, ...(doubled ? { requiredFunds: hand.bet } : {}),
        });
        BJ_HANDS.delete(u.id);
        return json(res, 200, { player: hand.player.map(cardStr), dealer: hand.dealer.map(cardStr), playerTotal, dealerTotal, payout, stake: hand.bet + settled.extraStake, result, done: true, balance: after });
      }
      return json(res, 400, { error: 'unknown action' });
    }

    if (p === '/api/games/tablegame' && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const body = await readBody(req);
      const game = String(body.game || 'baccarat');
      const bet = parseBet(body.bet);
      const pick = String(body.pick || '');
      const PICKS = {
        baccarat: /^(player|banker|tie)$/, dragontiger: /^(dragon|tiger|tie)$/,
        sicbo: /^(big|small|triple|anytie|total(?:[4-9]|1[0-7]))$/,
      };
      if (!PICKS[game]) return json(res, 400, { error: 'unknown game' });
      if (!PICKS[game].test(pick)) return json(res, 400, { error: 'Choose a valid bet' });
      const gate = checkCasinoGameAllowed(getSetting, game, bet);
      if (!gate.ok) return json(res, gate.status, { error: gate.error });
      if (u.balance < bet) return json(res, 400, { error: 'Insufficient balance' });
      const deck = shuffle(makeDeck(false));
      const rank = (c) => c.v;
      let payout = 0;
      let result = {};
      if (game === 'baccarat') {
        const p1 = [deck.pop(), deck.pop()];
        const b1 = [deck.pop(), deck.pop()];
        finishBaccarat(p1, b1, deck);
        const pt = baccaratTotal(p1), bt = baccaratTotal(b1);
        const winner = pt > bt ? 'player' : bt > pt ? 'banker' : 'tie';
        if (pick === winner) payout = bet * (winner === 'tie' ? 9 : winner === 'banker' ? 1.95 : 2);
        else if (winner === 'tie') payout = bet; // player/banker bets push on a tie
        result = { player: p1.map(cardStr), banker: b1.map(cardStr), playerTotal: pt, bankerTotal: bt, winner };
      } else if (game === 'dragontiger') {
        const d = [deck.pop()];
        const t = [deck.pop()];
        const dv = rank(d[0]), tv = rank(t[0]);
        const winner = dv > tv ? 'dragon' : tv > dv ? 'tiger' : 'tie';
        if (pick === winner) payout = bet * (winner === 'tie' ? 8 : 2);
        result = { dragon: d.map(cardStr), tiger: t.map(cardStr), winner, dragonRank: dv, tigerRank: tv };
      } else if (game === 'sicbo') {
        const dice = [1, 2, 3].map(() => 1 + randomInt(6));
        const sum = dice.reduce((a, b) => a + b, 0);
        const triple = dice[0] === dice[1] && dice[1] === dice[2];
        if (pick === 'big' && sum >= 11 && sum <= 17 && !triple) payout = bet * 2;
        else if (pick === 'small' && sum >= 4 && sum <= 10 && !triple) payout = bet * 2;
        else if (pick === 'triple' && triple) payout = bet * 30;
        else if (pick === 'anytie' && triple) payout = bet * 8;
        else if (pick.startsWith('total') && Number(pick.slice(5)) === sum) payout = bet * SICBO_TOTAL_PAYS[sum];
        result = { dice, sum, triple };
      } else {
        return json(res, 400, { error: 'unknown game' });
      }
      payout = Math.round(payout);
      const after = settleWager(u.id, game, bet, payout, `${game} ${pick} ${payout ? 'won' : 'lost'}`);
      return json(res, 200, { result, payout, bet, balance: after });
    }

    // ---------- player prop bets (Last Longer, Bankroll, ELO) ----------
    if (p === '/api/propbets' && req.method === 'GET') {
      const viewer = userByToken(tokenFrom(req) || '');
      return json(res, 200, {
        bets: PROP_BETS.list({ type: url.searchParams.get('type') || '', includeClosed: url.searchParams.get('closed') === '1' }),
        rules: PROP_BET_RULES,
        eligibleTournaments: viewer ? PROP_BETS.eligibleTournaments(viewer.id) : [],
        elo: viewer ? Number(viewer.elo ?? 1000) : null,
      });
    }
    if (p === '/api/propbets' && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const body = await readBody(req);
      // A stake that is not a whole number is left to PROP_BETS.create, which names the problem.
      const stake = Number.isInteger(Number(body?.amount)) ? Number(body.amount) : null;
      const gate = checkCasinoGameAllowed(getSetting, 'propbet', stake);
      if (!gate.ok) return json(res, gate.status, { error: gate.error });
      try {
        return json(res, 200, { bet: PROP_BETS.create(u.id, body), balance: db.prepare('SELECT balance FROM users WHERE id = ?').get(u.id).balance });
      } catch (e) {
        if (e instanceof PropBetError) return json(res, 400, { error: e.message });
        throw e;
      }
    }
    {
      const m = p.match(/^\/api\/propbets\/(\d+)(\/join)?$/);
      if (m && req.method === 'GET' && !m[2]) {
        const bet = PROP_BETS.detail(m[1]);
        return bet ? json(res, 200, { bet }) : json(res, 404, { error: 'Prop bet not found' });
      }
      if (m && req.method === 'POST' && m[2]) {
        const u = requireUser(req, res); if (!u) return;
        const gate = checkCasinoGameAllowed(getSetting, 'propbet', PROP_BETS.detail(m[1])?.amount ?? null);
        if (!gate.ok) return json(res, gate.status, { error: gate.error });
        try {
          return json(res, 200, { bet: PROP_BETS.join(u.id, m[1]), balance: db.prepare('SELECT balance FROM users WHERE id = ?').get(u.id).balance });
        } catch (e) {
          if (e instanceof PropBetError) return json(res, 400, { error: e.message });
          throw e;
        }
      }
    }

    if (p === '/api/games/propbet' && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const body = await readBody(req);
      const stake = parseBet(body.stake);
      const gate = checkCasinoGameAllowed(getSetting, 'propbet', stake);
      if (!gate.ok) return json(res, gate.status, { error: gate.error });
      if (u.balance < stake) return json(res, 400, { error: 'Insufficient balance' });
      const markets = {
        coinflip: { percent: 50, mult: 1.96 },
        river_ace: { percent: 22, mult: 4.2 },
        next_hand_red: { percent: 50, mult: 1.9 },
        any_flush: { percent: 18, mult: 5.1 },
        player_wins: { percent: 48, mult: 2.0 },
      };
      if (!Object.hasOwn(markets, String(body.market))) return json(res, 400, { error: 'Unknown market' });
      const m = markets[body.market];
      const won = randomInt(100) < m.percent;
      const payout = won ? Math.round(stake * m.mult) : 0;
      const after = settleWager(u.id, 'propbet', stake, payout, `Prop bet ${body.market} ${won ? 'won' : 'lost'}`);
      return json(res, 200, { won, payout, stake, balance: after, market: body.market });
    }

    // ---------- sessions & password ----------
    if (p === '/api/sessions' && req.method === 'GET') {
      const u = requireUser(req, res); if (!u) return;
      const rows = db.prepare(`SELECT device_id AS id, created_at, expires_at, device, token = ? AS current
        FROM sessions WHERE user_id = ? AND julianday(expires_at) > julianday('now') ORDER BY created_at DESC`)
        .all(sessionHash(tokenFrom(req)), u.id);
      return json(res, 200, { sessions: rows.map(r => ({ ...r, current: !!r.current })) });
    }
    if (p === '/api/sessions' && req.method === 'DELETE') {
      const u = requireUser(req, res); if (!u) return;
      const current = tokenFrom(req);
      revokeSessions('user_id = ? AND token != ?', u.id, sessionHash(current));
      db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(u.login, 'sessions_revoked', 'all other devices');
      return json(res, 200, { ok: true });
    }
    if (p.startsWith('/api/sessions/') && req.method === 'DELETE') {
      const u = requireUser(req, res); if (!u) return;
      const id = p.slice('/api/sessions/'.length);
      const result = revokeSessions('user_id = ? AND device_id = ? AND token != ?', u.id, id, sessionHash(tokenFrom(req)));
      if (!result) return json(res, 404, { error: 'No other device with that ID' });
      return json(res, 200, { ok: true });
    }
    if (p === '/api/password' && req.method === 'POST') {
      if (!requireUser(req, res)) return;
      const b = await readBody(req, AUTH_BODY_MAX_BYTES);
      return await passwordTurn(async () => {
        // Judge the session and password as they are now.
        const u = requireUser(req, res); if (!u) return;
        if (!await confirmPassword(res, u, b?.current)) return;
        if (typeof b.next !== 'string' || b.next.length < accountRecovery.minPasswordLength) return json(res, 400, { error: 'New password must be at least 6 characters' });
        const hashed = await hashPasswordAsync(b.next);
        if (!requireUser(req, res)) return; // Signed out or locked during the checks.
        const recoveryCancelled = setPassword(u.id, hashed);
        revokeSessions('user_id = ? AND token != ?', u.id, sessionHash(tokenFrom(req)));
        db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(u.login, 'password_changed', '');
        return json(res, 200, { ok: true, recoveryCancelled });
      }, abuseClientKey(req));
    }

    if (p === '/api/account/recovery') {
      const caller = requireUser(req, res); if (!caller) return;
      if (req.method === 'GET') return json(res, 200, accountRecovery.status(caller));
      if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' });
      const b = await readBody(req, AUTH_BODY_MAX_BYTES);
      return await passwordTurn(async () => {
        // As for a password change.
        const u = requireUser(req, res); if (!u) return;
        if (!accountRecovery.status(u).available) return json(res, 403, { error: 'Recovery codes are not available for this account.' });
        if (!await confirmPassword(res, u, b?.password)) return;
        const current = requireUser(req, res); if (!current) return;
        const code = accountRecovery.issue(current);
        db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(u.login, 'recovery_code_created', '');
        return json(res, 200, { code });
      }, abuseClientKey(req));
    }

    // ---------- friends ----------
    if (p.startsWith('/api/users/') && p.endsWith('/profile') && req.method === 'GET') {
      const viewer = requireUser(req, res); if (!viewer) return;
      if (!withinLimit(res, profileLimiter, viewer.id, 'You are opening profiles too quickly. Try again in a minute.')) return;
      const id = Number(p.split('/')[3]);
      const target = db.prepare('SELECT * FROM users WHERE id = ? AND deleted_at IS NULL AND banned = 0').get(id);
      if (!target) return json(res, 404, { error: 'not found' });
      const hands = db.prepare('SELECT players, result FROM hands WHERE table_id IS NOT NULL ORDER BY id DESC LIMIT 2000').all();
      let played = 0, won = 0, biggest = 0;
      for (const h of hands) {
        let players = [];
        try { players = JSON.parse(h.players || '[]'); } catch { continue; }
        if (!Array.isArray(players) || !players.some((x) => x && x.inHand !== false && Number(x.id) === id)) continue;
        played++;
        let result;
        try { result = JSON.parse(h.result); } catch { continue; }
        if (!Array.isArray(result?.winners)) continue;
        const awards = result.winners.filter(w => w && Number(w.id) === id);
        if (awards.length) won++;
        for (const w of awards) biggest = Math.max(biggest, Number(w.amount) || 0);
      }
      const friend = db.prepare('SELECT 1 FROM friends WHERE user_id = ? AND friend_id = ?').get(viewer.id, id);
      const pending = db.prepare("SELECT 1 FROM friend_requests WHERE from_id = ? AND to_id = ? AND status = 'pending'").get(viewer.id, id);
      return json(res, 200, {
        user: { id: target.id, nick: target.nick, avatar: target.avatar, vip_level: target.vip_level, country: target.country, created_at: target.created_at },
        crownWins: crownWins(db, id),
        stats: { played, won, biggest },
        ...(PUBLIC_PROFILE_STATS.read(id)||{}),
        friend: !!friend, pending: !!pending,
        online: [...LIVE_TABLES.values()].some((e) => e.table.seatOf(id)),
      });
    }

    if (p === '/api/friends' && req.method === 'GET') {
      const u = requireUser(req, res); if (!u) return;
      const rows = db.prepare(`SELECT f.friend_id AS id, u.nick, u.avatar, u.vip_level, f.created_at
        FROM friends f JOIN users u ON u.id = f.friend_id WHERE f.user_id = ? ORDER BY u.nick`).all(u.id);
      const online = (id) => {
        for (const e of LIVE_TABLES.values()) if (e.table.seats.some((s2) => s2.player && s2.player.id === id)) return true;
        return false;
      };
      return json(res, 200, { friends: rows.map((r) => ({ ...r, online: online(r.id) })) });
    }
    if (p === '/api/friends/requests' && req.method === 'GET') {
      const u = requireUser(req, res); if (!u) return;
      const incoming = db.prepare(`SELECT r.from_id AS id, u.nick, u.avatar, u.vip_level, r.created_at FROM friend_requests r JOIN users u ON u.id = r.from_id WHERE r.to_id = ? AND r.status = 'pending' ORDER BY r.created_at DESC`).all(u.id);
      const outgoing = db.prepare(`SELECT r.to_id AS id, u.nick, u.avatar, u.vip_level, r.created_at FROM friend_requests r JOIN users u ON u.id = r.to_id WHERE r.from_id = ? AND r.status = 'pending' ORDER BY r.created_at DESC`).all(u.id);
      return json(res, 200, { incoming, outgoing });
    }
    if (p === '/api/friends/requests' && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const b = await readBody(req);
      const nick = String(b.nick || '').trim();
      if (!nick) return json(res, 400, { error: 'Enter a nickname' });
      if (!withinLimit(res, friendRequestLimiter, u.id, 'You are sending friend requests too quickly. Try again in a minute.')) return;
      const target = db.prepare('SELECT * FROM users WHERE (lower(nick) = lower(?) OR lower(login) = lower(?)) AND deleted_at IS NULL AND banned = 0').get(nick, nick);
      if (!target) return json(res, 404, { error: 'Player not found' });
      if (target.id === u.id) return json(res, 400, { error: 'That is you' });
      if (db.prepare('SELECT 1 FROM friends WHERE user_id = ? AND friend_id = ?').get(u.id, target.id)) return json(res, 409, { error: 'Already friends' });
      const reverse = db.prepare("SELECT 1 FROM friend_requests WHERE from_id = ? AND to_id = ? AND status = 'pending'").get(target.id, u.id);
      if (reverse) {
        db.prepare("UPDATE friend_requests SET status = 'accepted' WHERE from_id = ? AND to_id = ?").run(target.id, u.id);
        db.prepare('INSERT OR IGNORE INTO friends (user_id, friend_id) VALUES (?,?)').run(u.id, target.id);
        db.prepare('INSERT OR IGNORE INTO friends (user_id, friend_id) VALUES (?,?)').run(target.id, u.id);
        notifyUser(target.id, { type: 'friend_accept', from_id: u.id, nick: u.nick });
        return json(res, 200, { ok: true, accepted: true, nick: target.nick });
      }
      // Asking again while the first request waits changes nothing and announces nothing.
      if (db.prepare("SELECT 1 FROM friend_requests WHERE from_id = ? AND to_id = ? AND status = 'pending'").get(u.id, target.id)) {
        return json(res, 200, { ok: true, requested: true, nick: target.nick });
      }
      db.prepare("INSERT INTO friend_requests (from_id,to_id,status) VALUES (?,?,'pending') ON CONFLICT(from_id,to_id) DO UPDATE SET status='pending', created_at=datetime('now')").run(u.id, target.id);
      notifyUser(target.id, { type: 'friend', from_id: u.id, nick: u.nick });
      return json(res, 200, { ok: true, requested: true, nick: target.nick });
    }
    if (p.startsWith('/api/friends/requests/') && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const from = Number(p.split('/')[4]);
      const b = await readBody(req);
      const row = db.prepare("SELECT * FROM friend_requests WHERE from_id = ? AND to_id = ? AND status = 'pending'").get(from, u.id);
      if (!row) return json(res, 404, { error: 'Request not found' });
      if (b.action === 'accept') {
        db.prepare("UPDATE friend_requests SET status = 'accepted' WHERE from_id = ? AND to_id = ?").run(from, u.id);
        db.prepare('INSERT OR IGNORE INTO friends (user_id, friend_id) VALUES (?,?)').run(u.id, from);
        db.prepare('INSERT OR IGNORE INTO friends (user_id, friend_id) VALUES (?,?)').run(from, u.id);
        notifyUser(from, { type: 'friend_accept', from_id: u.id, nick: u.nick });
        return json(res, 200, { ok: true });
      }
      db.prepare("UPDATE friend_requests SET status = 'declined' WHERE from_id = ? AND to_id = ?").run(from, u.id);
      return json(res, 200, { ok: true });
    }
    if (p.startsWith('/api/friends/') && req.method === 'DELETE') {
      const u = requireUser(req, res); if (!u) return;
      const id = Number(p.split('/')[3]);
      db.prepare('DELETE FROM friends WHERE user_id = ? AND friend_id = ?').run(u.id, id);
      return json(res, 200, { ok: true });
    }

    // ---------- OpenPlayers rewards ----------
    if (p === '/api/ocean' && req.method === 'GET') {
      const u = requireUser(req, res); if (!u) return;
      const lvl = oceanTierFor(u.ocean_points);
      const next = OCEAN_LADDER[OCEAN_LADDER.indexOf(lvl) + 1] || null;
      const hist = db.prepare("SELECT * FROM transactions WHERE user_id = ? AND kind = 'ocean' ORDER BY id DESC LIMIT 20").all(u.id);
      return json(res, 200, {
        gems: u.gems, points: u.ocean_points ?? 0, level: { ...lvl, rank: OCEAN_LADDER.indexOf(lvl) }, next,
        progress: next ? Math.floor((((u.ocean_points ?? 0) - lvl.min) / (next.min - lvl.min)) * 100) : 100,
        items: GEM_VOUCHERS, history: hist,
      });
    }
    if (p === '/api/ocean/buy' && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const b = await readBody(req);
      const item = GEM_VOUCHERS.find((i) => i.id === b.item);
      if (!item) return json(res, 400, { error: 'unknown item' });
      if (u.gems < item.cost) return json(res, 400, { error: 'Not enough gems' });
      buyOceanItem(u.id, item);
      const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(u.id);
      return json(res, 200, { ok: true, gems: fresh.gems, balance: fresh.balance, play_chips: fresh.balance / 100, tickets: fresh.tickets });
    }

    // ---------- honeymoon ----------
    if (p === '/api/honeymoon' && req.method === 'GET') {
      const u = requireUser(req, res); if (!u) return;
      const day = new Date().toISOString().slice(0, 10);
      const welcome = getClaim(u.id, 'honeymoon', 'welcome');
      const daily = getClaim(u.id, 'honeymoon', day);
      return json(res, 200, {
        welcome: { claimed: !!welcome?.claimed, amount: 500 },
        daily: { claimed: !!daily?.claimed, amount: 100, open: dailyGiftOpen(u.created_at) },
        missions: true,
      });
    }
    if (p === '/api/honeymoon/claim' && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const b = await readBody(req);
      const step = String(b.step || '');
      if (!['welcome', 'daily'].includes(step)) return json(res, 400, { error: 'unknown step' });
      if (step === 'daily' && !dailyGiftOpen(u.created_at)) return json(res, 400, { error: 'The daily gift is for your first week' });
      const period = step === 'welcome' ? 'welcome' : new Date().toISOString().slice(0, 10);
      const amount = step === 'welcome' ? 500 : 100;
      const award = claimReward(u.id, 'honeymoon', period, amount, 'USD', step === 'welcome' ? 'Welcome Bonus' : 'Welcome Bonus daily gift');
      if (!award.claimed) return json(res, 400, { error: 'Already claimed' });
      return json(res, 200, { ok: true, amount, balance: award.balance });
    }

    // ---------- player care ----------
    if (p === '/api/ggcare' && req.method === 'GET') {
      const u = requireUser(req, res); if (!u) return;
      const day = new Date().toISOString().slice(0, 10);
      const claimed = getClaim(u.id, 'ggcare', day);
      return json(res, 200, { jackpot: getSetting('jackpot', JACKPOT_SEED), claimed: !!claimed?.claimed, amount: claimed?.amount || 0 });
    }
    if (p === '/api/ggcare/claim' && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const day = new Date().toISOString().slice(0, 10);
      const award = claimReward(u.id, 'ggcare', day, 500, 'USD', 'Player Care daily bonus');
      if (!award.claimed) return json(res, 400, { error: 'Already claimed today' });
      return json(res, 200, { ok: true, amount: award.amount, balance: award.balance });
    }

    // ---------- brand assets ----------
    if (p === '/api/brand') {
      const rows = db.prepare('SELECT slot, updated_at FROM brand_assets').all();
      const out = {};
      for (const r of rows) out[r.slot] = `/api/brand/${r.slot}?v=${encodeURIComponent(r.updated_at)}`;
      out.introSeconds = startupCardSeconds(getSetting);
      const macApp = macAppUrl();
      if (macApp) out.macApp = macApp;
      return json(res, 200, out);
    }
    if (p.startsWith('/api/brand/') && req.method === 'GET') {
      const slot = p.split('/')[3];
      const row = db.prepare('SELECT mime, data FROM brand_assets WHERE slot = ?').get(slot);
      if (!row) return json(res, 404, { error: 'not set' });
      res.writeHead(200, { 'content-type': row.mime, 'cache-control': 'public, max-age=31536000, immutable' });
      return res.end(Buffer.from(row.data, 'base64'));
    }
    if (p === '/api/admin/brand' && req.method === 'POST') {
      const a = requireAdmin(req, res); if (!a) return;
      const b = await readBody(req);
      const slot = String(b.slot || '');
      if (!BRAND_SLOTS.includes(slot)) return json(res, 400, { error: 'invalid slot' });
      const m = String(b.dataUrl || '').match(/^data:(image\/(?:png|jpeg|webp|gif));base64,(.+)$/);
      if (!m) return json(res, 400, { error: 'invalid image' });
      const bytes = Buffer.from(m[2], 'base64');
      if (bytes.length > 3 * 1024 * 1024) return json(res, 400, { error: 'image too large (3 MB max)' });
      db.prepare(`INSERT INTO brand_assets (slot,mime,data,updated_at) VALUES (?,?,?,datetime('now'))
        ON CONFLICT(slot) DO UPDATE SET mime=excluded.mime, data=excluded.data, updated_at=datetime('now')`)
        .run(slot, m[1], bytes.toString('base64'));
      db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(a.login, 'brand_upload', slot);
      return json(res, 200, { ok: true, slot });
    }
    if (p.startsWith('/api/admin/brand/') && req.method === 'DELETE') {
      const a = requireAdmin(req, res); if (!a) return;
      const slot = p.split('/')[4];
      if (!BRAND_SLOTS.includes(slot)) return json(res, 400, { error: 'invalid slot' });
      db.prepare('DELETE FROM brand_assets WHERE slot = ?').run(slot);
      db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(a.login, 'brand_reset', slot);
      return json(res, 200, { ok: true });
    }

    if (p === '/api/spin/info' && req.method === 'GET') {
      const buyIn = Number(url.searchParams.get('buyin'));
      try { return json(res, 200, { info: spinInfo(buyIn) }); } catch { return json(res, 400, { error: 'unknown Jackpot SNG stake' }); }
    }
    const flightStats = /^\/api\/tables\/([\w-]+)\/(?:hud|vpip|leaderboard)$/.exec(p);
    if (flightStats) {
      const tournamentId = LIVE_TABLES.get(flightStats[1])?.table.cfg.tournamentId;
      if (tournamentId && !canViewTournament(tournamentId, userByToken(tokenFrom(req))?.id)) return json(res, 404, { error: 'table not found' });
    }
    // ---------- opponent HUD (room-scoped, public information only) ----------
    {
      const m = /^\/api\/tables\/([\w-]{1,64})\/hud$/.exec(p);
      if (m && req.method === 'GET') {
        const u = requireUser(req, res); if (!u) return;
        const row = tableRow(m[1]);
        if (clubBlocksTable(row, u.id)) return json(res, 403, { error: 'Club membership required.' });
        const nick = String(url.searchParams.get('nick') || '').slice(0, 40);
        const id = String(url.searchParams.get('id') || '').slice(0, 64);
        if (!nick && !id) return json(res, 400, { error: 'missing nick' });
        if (!row) return json(res, 404, { error: 'table not found' });
        return json(res, 200, { hud: TABLE_STATS.hud(m[1], hudIdentity(m[1], { id, nick })) });
      }
    }
    // ---------- seat VPIP badges (native PlayerCell number; public table information) ----------
    {
      const m = /^\/api\/tables\/([\w-]{1,64})\/vpip$/.exec(p);
      if (m && req.method === 'GET') {
        const u = requireUser(req, res); if (!u) return;
        const row = tableRow(m[1]);
        if (clubBlocksTable(row, u.id)) return json(res, 403, { error: 'Club membership required.' });
        const live = LIVE_TABLES.get(m[1]);
        if (!live) return json(res, 404, { error: 'table not found' });
        const seated = live.table.occupiedSeats().filter((s) => s.player.nick).map((s) => ({ id: s.player.id, nick: s.player.nick }));
        return json(res, 200, { vpip: TABLE_STATS.vpips(m[1], seated) });
      }
    }
    // ---------- table Daily Leaderboard ribbon (native "{0} Daily Leaderboard", Total Prize, My Points) ----------
    {
      const m = /^\/api\/tables\/([\w-]{1,64})\/leaderboard$/.exec(p);
      if (m && req.method === 'GET') {
        const u = requireUser(req, res); if (!u) return;
        const row = tableRow(m[1]);
        if (clubBlocksTable(row, u.id)) return json(res, 403, { error: 'Club membership required.' });
        const live = LIVE_TABLES.get(m[1]);
        if (!live) return json(res, 404, { error: 'table not found' });
        const stake = leaderboardStake(live.table);
        if (!stake) return json(res, 200, { leaderboard: null });
        return json(res, 200, { leaderboard: DAILY_LEADERBOARD.view({ stake, userId: u.id }) });
      }
    }
    // ---------- player notes ----------
    if (p === '/api/notes' && req.method === 'GET') {
      const u = requireUser(req, res); if (!u) return;
      return json(res, 200, { notes: PLAYER_NOTES.list(u.id), labels: PLAYER_LABELS.get(u.id) });
    }
    if (p === '/api/notes/labels' && req.method === 'PUT') {
      const u = requireUser(req, res); if (!u) return;
      const b = await readBody(req);
      if (!PLAYER_LABELS.set(u.id, b.labels)) return json(res, 400, { error: 'Use ten single-line label titles, each at most 20 characters' });
      return json(res, 200, { ok: true, labels: PLAYER_LABELS.get(u.id) });
    }
    if (p === '/api/notes' && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const b = await readBody(req);
      const color = normalizeNoteColor(b.color);
      if (!color) return json(res, 400, { error: 'unknown note colour' });
      // Stored by account id; a bare nick is resolved to the seated player server-side.
      const saved = PLAYER_NOTES.save(u.id, { key: b.key, targetId: b.targetId, target: b.target, tableId: b.tableId }, b.note, color);
      if (!saved.ok) return json(res, 400, { error: saved.error });
      return json(res, 200, saved);
    }

    // ---------- chat ----------
    if (p === '/api/chat' && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      if (u.chat_muted) return json(res, 403, { error: 'Chat is muted' });
      const body = await readBody(req);
      const msg = String(body.message || '').slice(0, 300);
      if (!msg.trim()) return json(res, 400, { error: 'empty' });
      if (chatLimiter.isBlocked(`lobby:${u.id}`)) return json(res, 429, { error: 'You are sending messages too quickly' });
      chatLimiter.record(`lobby:${u.id}`);
      db.prepare('INSERT INTO chat_messages (user_id,nick,channel,message) VALUES (?,?,?,?)').run(u.id, u.nick, 'lobby', msg);
      return json(res, 200, { ok: true });
    }

    if (p === '/api/notifications/stream' && req.method === 'GET') {
      const u = userByToken(tokenFrom(req));
      if (!u) return json(res, 401, { error: 'unauthorized' });
      if (u.banned) return json(res, 403, { error: 'account banned' });
      const network = abuseClientKey(req);
      if (SSE_CLIENTS.get(u.id)?.size >= STREAMS_PER_USER || (network && openStreams.full(network))) {
        return json(res, 429, { error: 'Too many open pages. Close one to get live notifications here.' });
      }
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      });
      res.write('retry: 5000\n\n');
      const set = SSE_CLIENTS.get(u.id) || new Set();
      trackSessionConnection(tokenFrom(req), res, replaced => {
        if (res.writableEnded || res.destroyed) return;
        res.end(replaced ? 'event: session-replaced\ndata: {}\n\n' : undefined);
      });
      set.add(res);
      SSE_CLIENTS.set(u.id, set);
      if (network) openStreams.opened(network);
      res.once('close', () => {
        set.delete(res);
        if (!set.size && SSE_CLIENTS.get(u.id) === set) SSE_CLIENTS.delete(u.id);
        if (network) openStreams.closed(network);
      });
      // A registrant who opens the app after the start still learns where they sit.
      announceAwaySeats(u.id);
      return;
    }

    if (p === '/api/notifications' && req.method === 'GET') {
      const u = requireUser(req, res); if (!u) return;
      const requests = db.prepare(`SELECT r.from_id AS id, u.nick, r.created_at FROM friend_requests r JOIN users u ON u.id = r.from_id WHERE r.to_id = ? AND r.status = 'pending' ORDER BY r.created_at DESC`).all(u.id);
      const dm = db.prepare('SELECT COUNT(*) AS n FROM direct_messages WHERE to_id = ? AND read_at IS NULL').get(u.id).n;
      const dmLatest = db.prepare('SELECT id, created_at FROM direct_messages WHERE to_id = ? AND read_at IS NULL ORDER BY id DESC LIMIT 1').get(u.id);
      const upcoming = db.prepare(`SELECT t.id, t.name, strftime('%Y-%m-%dT%H:%M:%fZ', t.start_at) AS start_at, r.created_at FROM tourney_regs r JOIN tournaments t ON t.id = r.tournament_id
        WHERE r.user_id = ? AND t.enabled = 1 AND t.status = 'registering' AND julianday(t.start_at) > julianday('now') ORDER BY julianday(t.start_at) LIMIT 5`).all(u.id);
      const dailyClaimed = db.prepare("SELECT 1 FROM bonus_claims WHERE user_id = ? AND claim_key = ?").get(u.id, `daily:${new Date().toISOString().slice(0, 10)}`);
      const items = [];
      for (const r of requests) items.push({ key: `friend:${r.id}`, kind: 'friend', icon: '👥', title: `${r.nick} sent a friend request`, body: 'Open Friends to accept or decline.', link: '/my-page?tab=friends', created_at: r.created_at });
      if (dm > 0) items.push({ key: `dm:${dmLatest?.id || 0}`, kind: 'dm', icon: '💬', title: `${dm} unread direct message${dm === 1 ? '' : 's'}`, body: 'Open Messages to reply.', link: '/my-page?tab=messages', created_at: dmLatest?.created_at });
      for (const t of upcoming) items.push({ key: `tournament:${t.id}`, kind: 'tournament', icon: '🏆', title: t.name, start_at: t.start_at, body: `Starts ${t.start_at.slice(0, 16).replace('T', ' ')} UTC`, link: `/tournaments?id=${encodeURIComponent(t.id)}`, created_at: t.created_at });
      const prizes = db.prepare(`SELECT id, amount, memo, created_at FROM transactions
        WHERE user_id = ? AND kind = 'daily_leaderboard' AND created_at >= datetime('now', ?) ORDER BY id DESC LIMIT 10`).all(u.id, `-${NOTICE_DAYS} days`);
      for (const row of prizes) items.push(prizeNoticeItem(row));
      for (const item of organizerClubs.outcomeNotices(u.id)) items.push(item);
      for (const item of organizerEventNotices(u.id)) items.push(item);
      if (!dailyClaimed) items.push({ key: `bonus:daily:${new Date().toISOString().slice(0, 10)}`, kind: 'bonus', icon: '🎁', title: 'Daily freebie is ready', body: 'Claim it in the Cashier.', link: '/cashier', created_at: new Date().toISOString() });
      const read = new Set(db.prepare('SELECT item_key FROM notification_reads WHERE user_id = ?').all(u.id).map((r) => r.item_key));
      const withRead = items.map((i) => ({ ...i, read: read.has(i.key) }));
      const visible = withRead.filter((i) => !i.read);
      const all = new URL(req.url, 'http://x').searchParams.get('all') === '1';
      return json(res, 200, { items: all ? withRead : visible, unread: visible.length });
    }

    if (p === '/api/notifications/read' && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const b = await readBody(req);
      const keys = Array.isArray(b.keys) ? b.keys.slice(0, 50) : [];
      const mark = db.prepare('INSERT OR IGNORE INTO notification_reads (user_id,item_key) VALUES (?,?)');
      for (let attempt = 0; ; attempt++) {
        try {
          for (const key of keys) if (typeof key === 'string' && key.length <= 160) mark.run(u.id, key);
          // The feed shows recent items only, so the oldest marks are never asked for again.
          db.prepare(`DELETE FROM notification_reads WHERE user_id = ? AND rowid NOT IN
            (SELECT rowid FROM notification_reads WHERE user_id = ? ORDER BY rowid DESC LIMIT 500)`).run(u.id, u.id);
          break;
        } catch (err) {
          if (err.errcode !== 5) throw err;
          if (attempt === 5) {
            res.setHeader('Retry-After', '1');
            return json(res, 503, { error: 'Database busy; retry marking notifications as read.' });
          }
          await new Promise(resolve => setTimeout(resolve, 5));
        }
      }
      return json(res, 200, { ok: true });
    }

    if (p === '/api/messages' && req.method === 'GET') {
      const u = requireUser(req, res); if (!u) return;
      const page = parseBeforeParam(url.searchParams.get('before'));
      if (page.error) return json(res, 400, { error: page.error });
      return json(res, 200, listDirectThreads(db, u.id, { before: page.before }));
    }

    if (p === '/api/messages' && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      if (u.chat_muted) return json(res, 403, { error: 'Chat is muted' });
      const body = await readBody(req);
      const text = String(body.message || '').trim().slice(0, 500);
      if (!text) return json(res, 400, { error: 'Message is empty' });
      let peer = null;
      if (body.peerId) peer = db.prepare('SELECT id,nick FROM users WHERE id = ? AND deleted_at IS NULL AND banned = 0').get(Number(body.peerId));
      else if (body.nick) peer = db.prepare('SELECT id,nick FROM users WHERE nick = ? COLLATE NOCASE AND deleted_at IS NULL AND banned = 0').get(String(body.nick));
      if (!peer || peer.id === u.id) return json(res, 400, { error: 'Recipient not found' });
      if (!withinLimit(res, directMessageLimiter, u.id, 'You are sending messages too quickly. Try again in a minute.')) return;
      const info = db.prepare('INSERT INTO direct_messages (from_id,to_id,body) VALUES (?,?,?)').run(u.id, peer.id, text);
      notifyUser(peer.id, { type: 'dm', from_id: u.id, nick: u.nick, messageId: Number(info.lastInsertRowid) });
      return json(res, 200, { ok: true, id: Number(info.lastInsertRowid), peer });
    }

    // My Page marks a conversation's messages read once it shows them.
    const readMark = /^\/api\/messages\/(\d+)\/read$/.exec(p);
    if (readMark && req.method === 'POST') {
      const u = requireUser(req, res); if (!u) return;
      const range = parseReadRange(await readBody(req));
      if (range.error) return json(res, 400, { error: range.error });
      return json(res, 200, { ok: true, marked: markDirectRead(db, u.id, Number(readMark[1]), range) });
    }

    if (p.startsWith('/api/messages/') && req.method === 'GET') {
      const u = requireUser(req, res); if (!u) return;
      const peer = Number(p.split('/')[3]);
      if (!peer) return json(res, 400, { error: 'invalid peer' });
      const page = parseBeforeParam(url.searchParams.get('before'));
      if (page.error) return json(res, 400, { error: page.error });
      return json(res, 200, readDirectThread(db, u.id, peer, { before: page.before }));
    }

    if (await handleSupportRequestRoute(req, res, url)) return;

    if (p === '/api/chat') {
      const rows = db.prepare(`SELECT * FROM chat_messages WHERE channel='lobby' ORDER BY id DESC LIMIT 50`).all().reverse();
      return json(res, 200, { messages: rows });
    }

    /* ---------------- admin ---------------- */
    if (await handleAdminSupportRoute(req, res, url)) return;
    if (await SHARED_SEATS.handle(req, res, url)) return;
    if (await handleAdminNervixPayRoute(req, res, url)) return;
    if (await handleAdminOrganizersRoute(req, res, url)) return;
    if (await handleAdminCreatorsRoute(req, res, url)) return;
    if (await handleAdminCasinoRoute(req, res, url)) return;
    if (await handleAdminWaitlistRoute(req, res, p)) return;
    if (await handleAdminBackupRoute(req, res, url)) return;
    if (await handleAdminRestoreRoute(req, res, url)) return;
    if (await handleAdminSnapshotRoutes(req, res, url)) return;
    if (await handleAdminTableDuplicateRoute(req, res, url)) return;
    if (handleAdminChatRoute(req, res, url)) return;
    if (p.startsWith('/api/admin/export/') && req.method === 'GET') {
      const a = requireAdmin(req, res); if (!a) return;
      const kind = p.split('/')[4];
      const toCsv = (rows, cols) => [cols.join(','), ...rows.map((r) => cols.map((c) => csvField(r[c])).join(','))].join('\n');
      let csv = '';
      if (kind === 'users') {
        const parsed = parseUsersQuery(url.searchParams);
        if (!parsed.ok) return json(res, 400, { error: parsed.error });
        const { sql, params } = usersWhere(parsed.filters);
        const rows = db.prepare(`SELECT id, login, nick, email, balance, balance / 100.0 AS play_chips, tickets, gems, vip_level, is_admin, created_at FROM users ${sql} ORDER BY id`).all(...params);
        csv = toCsv(rows, ['id', 'login', 'nick', 'email', 'balance', 'play_chips', 'tickets', 'gems', 'vip_level', 'is_admin', 'created_at']);
      } else if (kind === 'transactions') {
        const rows = db.prepare('SELECT t.id, t.user_id, u.login, t.kind, t.amount, t.currency, t.memo, t.created_at FROM transactions t LEFT JOIN users u ON u.id = t.user_id ORDER BY t.id DESC LIMIT 5000').all();
        csv = toCsv(rows, ['id', 'user_id', 'login', 'kind', 'amount', 'currency', 'memo', 'created_at']);
      } else if (kind === 'hands') {
        const rows = db.prepare('SELECT id, table_name, hand_no, board, pot, hero_cards, result, created_at FROM hands ORDER BY id DESC LIMIT 5000').all();
        csv = toCsv(rows, ['id', 'table_name', 'hand_no', 'board', 'pot', 'hero_cards', 'result', 'created_at']);
      } else if (kind === 'tournaments') {
        const rows = db.prepare('SELECT id, name, format, buyin, fee, gtd, entrants, max_players, status, start_at FROM tournaments ORDER BY id').all();
        csv = toCsv(rows, ['id', 'name', 'format', 'buyin', 'fee', 'gtd', 'entrants', 'max_players', 'status', 'start_at']);
      } else {
        return json(res, 400, { error: 'unknown export' });
      }
      readLog.exported(a, kind);
      res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="openplayers-${kind}.csv"` });
      return res.end('\uFEFF' + csv);
    }

    if (p === '/api/admin/platform' || p === '/api/admin/tournaments/live') {
      const a = requireAdmin(req, res); if (!a) return;
      const report = buildPlatformReport({
        versionInfo: appVersionInfo(),
        wss,
        liveTables: LIVE_TABLES,
        tournamentRooms: TOURNAMENT_ROOMS,
        db,
        dbPath: path.join(DATA_DIR, 'ggpoker.db'),
      });
      if (p.endsWith('/live')) return json(res, 200, { ok: true, now: report.now, tournaments: report.tournaments });
      return json(res, 200, report);
    }

    if (p === '/api/admin/tournaments/snapshot-all' && req.method === 'POST') {
      const a = requireAdmin(req, res); if (!a) return;
      const result = ROOM_OWNER.snapshotAll();
      db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(a.login, 'tournament_snapshot_all', `${result.saved}/${result.rooms.length} saved`);
      return json(res, 200, { ok: true, ...result });
    }

    if (p.startsWith('/api/admin/tournaments/') && p.endsWith('/snapshot') && req.method === 'POST') {
      const a = requireAdmin(req, res); if (!a) return;
      const id = decodeURIComponent(p.split('/')[4]);
      const room = ROOM_OWNER.get(id);
      if (!room) return json(res, 404, { error: 'room not running' });
      const result = ROOM_OWNER.snapshot(id);
      db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(a.login, 'tournament_snapshot', `${id}: ${result.ok ? `${result.bytes} bytes` : result.reason}`);
      return json(res, 200, result);
    }

    if (p.startsWith('/api/admin/tournaments/') && p.endsWith('/level') && req.method === 'POST') {
      const a = requireAdmin(req, res); if (!a) return;
      const id = decodeURIComponent(p.split('/')[4]);
      const room = TOURNAMENT_ROOMS.get(id);
      if (!room) return json(res, 404, { error: 'room not running' });
      if (!requireManagement(a, 'tournaments-manager', 'admin_tournament_level', res)) return;
      const body = await readBody(req);
      const result = advanceRoomLevel(room, { delta: body.delta ?? 1, liveTables: LIVE_TABLES });
      if (result.ok) {
        saveTournamentRoom(room);
        db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(a.login, 'tournament_level', `${id}: L${result.level}`);
      } else {
        db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(a.login, 'tournament_level', `${id}: skipped ${result.reason}`);
      }
      return json(res, 200, result);
    }

    const auditMatch = p.match(/^\/api\/admin\/tournaments\/([^/]+)\/audit$/);
    if (auditMatch && req.method === 'GET') {
      const a = requireAdmin(req, res); if (!a) return;
      const tournamentId = decodeURIComponent(auditMatch[1]);
      const tournament = db.prepare('SELECT id,name,game,format,mode,status,owner_id FROM tournaments WHERE id=?').get(tournamentId);
      if (!tournament) return json(res, 404, { error: 'Tournament not found' });
      const limitRaw = Number(url.searchParams.get('limit') || 50), offsetRaw = Number(url.searchParams.get('offset') || 0);
      const walletLimitRaw = Number(url.searchParams.get('walletLimit') || 50), walletOffsetRaw = Number(url.searchParams.get('walletOffset') || 0);
      const limit = Number.isSafeInteger(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 200) : 50;
      const offset = Number.isSafeInteger(offsetRaw) && offsetRaw >= 0 ? offsetRaw : 0;
      const walletLimit = Number.isSafeInteger(walletLimitRaw) && walletLimitRaw > 0 ? Math.min(walletLimitRaw, 200) : 50;
      const walletOffset = Number.isSafeInteger(walletOffsetRaw) && walletOffsetRaw >= 0 ? walletOffsetRaw : 0;
      const total = db.prepare('SELECT COUNT(*) n FROM hands WHERE tournament_id=?').get(tournamentId).n;
      const walletTotal = db.prepare('SELECT COUNT(*) n FROM transactions WHERE tournament_id=?').get(tournamentId).n;
      const rows = db.prepare('SELECT hand_id,hand_no,table_id,table_name,game,players,board,pot,result,actions,meta,created_at FROM hands WHERE tournament_id=? ORDER BY id DESC LIMIT ? OFFSET ?').all(tournamentId, limit, offset);
      const clean = (value) => { if (!value || typeof value !== 'object') return value; if (Array.isArray(value)) return value.map(clean); const out = {}; for (const [k,v] of Object.entries(value)) if (!['cards','heroCards','hero_cards','holeCards','hole_cards'].includes(k)) out[k] = clean(v); return out; };
      const hands = rows.map((row) => ({ ...row, pot: flipHistoryPot(row.pot, JSON.parse(row.result || '{}'), JSON.parse(row.meta || '{}')), players: clean(JSON.parse(row.players || '[]')), result: clean(JSON.parse(row.result || '{}')), actions: clean(JSON.parse(row.actions || '[]')), meta: clean(JSON.parse(row.meta || '{}')) }));
      const walletEntries = db.prepare('SELECT id,user_id,kind,currency,amount,balance_after,memo,reference,created_at FROM transactions WHERE tournament_id=? ORDER BY id DESC LIMIT ? OFFSET ?').all(tournamentId, walletLimit, walletOffset);
      const dealRow=db.prepare('SELECT receipt FROM go_deals WHERE event=?').get(tournamentId);
      return json(res, 200, { tournament, hands, walletEntries, goDeal:dealRow?JSON.parse(dealRow.receipt):null, paging: { limit, offset, total }, walletPaging: { limit: walletLimit, offset: walletOffset, total: walletTotal } });
    }

    if (p === '/api/admin/rotation-health' && req.method === 'GET') {
      if (!requireAdmin(req, res)) return;
      if (!rotationSnapshot || Date.now() - rotationSnapshot.checkedAt >= 30000) checkRotation();
      return rotationSnapshot ? json(res, 200, rotationSnapshot) : json(res, 503, {error:'Monitoring unavailable'});
    }
    if (p === '/api/admin/stats') {
      const a = requireAdmin(req, res); if (!a) return;
      const users = db.prepare('SELECT COUNT(*) c FROM users WHERE deleted_at IS NULL').get().c;
      const hands = db.prepare('SELECT COUNT(*) c FROM hands').get().c;
      const tables = db.prepare('SELECT COUNT(*) c FROM tables').get().c;
      const tourneys = db.prepare('SELECT COUNT(*) c FROM tournaments').get().c;
      const turnover = db.prepare(`SELECT COALESCE(SUM(ABS(amount)),0) s FROM transactions`).get().s;
      const live = [...LIVE_TABLES.values()].map((e) => ({ id: e.table.cfg.id, name: e.table.cfg.name, players: e.table.occupiedSeats().length, hand: e.table.handNo, street: e.table.street }));
      return json(res, 200, { users, hands, tables, tourneys, turnover, live, online: countOnline(wss.clients, PRESENCE.recent()), jackpot: getSetting('jackpot'), mint_bot: getSetting('mint_bot_total', 0), mint_spin: getSetting('mint_spin_total', 0) });
    }

    if (await handleAdminHandsRoute(req, res, url)) return;
    if (p.startsWith('/api/admin/hands/') && req.method === 'GET') {
      const a = requireAdmin(req, res); if (!a) return;
      const handId = decodeURIComponent(p.split('/')[4]);
      const row = db.prepare(`SELECT h.*, ${HAND_WHOLE_CHIPS} AS whole_chips FROM hands h WHERE h.hand_id = ? ORDER BY h.id DESC LIMIT 1`).get(handId);
      if (!row) return json(res, 404, { error: 'Hand not found' });
      const hand = storedHand(row);
      if (a.is_admin) readLog.viewed(a, 'view_hand', handId); // Support staff never receive the cards.
      return json(res, 200, { hand: a.is_admin ? hand : staffHand(hand) });
    }

    if (p === '/api/admin/reports' && req.method === 'GET') {
      const a = requireAdmin(req, res); if (!a) return;
      const status = url.searchParams.get('status') || 'all';
      if (!['all', 'open', 'resolved', 'dismissed'].includes(status)) return json(res, 400, { error: 'Unknown report status' });
      const limit = usersPageLimit(url.searchParams.get('limit'));
      const offset = usersPageOffset(url.searchParams.get('offset'));
      // Staff never learn who reported them or a colleague: those reports wait for an administrator.
      const matching = `FROM reports r JOIN users ur ON ur.id = r.reporter_id JOIN users ut ON ut.id = r.target_id
        WHERE (? = 'all' OR r.status = ?)${a.is_admin ? '' : ' AND ut.is_admin = 0 AND ut.staff_role IS NULL'}`;
      const rows = db.prepare(`SELECT r.*, ur.nick AS reporter_nick, ut.nick AS target_nick ${matching}
        ORDER BY CASE r.status WHEN 'open' THEN 0 ELSE 1 END, r.id DESC LIMIT ? OFFSET ?`).all(status, status, limit, offset);
      return json(res, 200, { reports: rows, total: db.prepare(`SELECT COUNT(*) n ${matching}`).get(status, status).n });
    }
    if (p.startsWith('/api/admin/reports/') && req.method === 'POST') {
      if (!requireAdmin(req, res)) return;
      const id = Number(p.split('/')[4]);
      const b = await readBody(req);
      const a = requireAdmin(req, res); if (!a) return; // The role may have been taken away while the body arrived.
      const status = b.action === 'resolve' ? 'resolved' : b.action === 'dismiss' ? 'dismissed' : null;
      if (!status) return json(res, 400, { error: 'Unknown action' });
      const report = db.prepare('SELECT r.status, u.id, u.is_admin, u.staff_role FROM reports r LEFT JOIN users u ON u.id = r.target_id WHERE r.id = ?').get(id);
      if (!report) return json(res, 404, { error: 'Report not found' });
      if (!mayModerate(a, report)) return json(res, 403, { error: STAFF_REFUSED });
      if (report.status !== 'open') return json(res, 409, { error: `This report is already ${report.status}.` });
      inAdminTransaction(() => {
        db.prepare("UPDATE reports SET status = ?, resolved_at = datetime('now') WHERE id = ?").run(status, id);
        db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(a.login, 'report_' + status, `report ${id}`);
      });
      return json(res, 200, { ok: true });
    }

    if (handleAdminUsersListRoute(req, res, url)) return;
    if (handleStaffAccessRoute(req, res, url)) return;
    if (await broadcasts.handle(req, res, url)) return;
    if (await handleAnalyticsRoute(req, res, url)) return;
    if (await handleAdminProvisioningRoute(req, res, url)) return;

    if (p.startsWith('/api/admin/users/') && req.method === 'POST') {
      if (!requireAdmin(req, res)) return;
      const id = Number(p.split('/')[4]);
      const body = await readBody(req);
      const a = requireAdmin(req, res); if (!a) return; // The role may have been taken away while the body arrived.
      if (!a.is_admin && !staffMayAct(a, body.action, db.prepare('SELECT is_admin, staff_role, banned FROM users WHERE id = ?').get(id), body)) {
        return json(res, 403, { error: STAFF_REFUSED });
      }
      if (body.action === 'set_staff') {
        const result = setStaffRole(a, id, body.role ?? null, body.days);
        return json(res, result.status, result.body);
      }
      if (body.action === 'set_admin') {
        const result = setAdminRole(a, id, body.admin);
        return json(res, result.status, result.body);
      }
      const target = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
      if (!target) return json(res, 404, { error: 'not found' });
      if (body.action === 'credit') {
        const amount = toInt(body.amount, { min: -1e12, max: 1e12 });
        if (amount === null || amount === 0) return json(res, 400, { error: 'Enter a whole, non-zero amount' });
        const reason = cleanGrantReason(body.reason);
        if (!reason) return json(res, 400, { error: `Give a reason of ${GRANT_REASON.min}-${GRANT_REASON.max} characters` });
        if (target.balance + amount < 0) return json(res, 400, { error: 'Debit exceeds the balance' });
        // The client may supply an idempotency key; without one the credit is simply applied once.
        const reference = body.reference ? `admin:credit:${body.reference}` : null;
        if (reference) {
          const existing = transactionByReference(id, reference);
          if (existing) {
            if (existing.amount !== amount) return json(res, 409, { error: 'Idempotency key reused with a different amount' });
            const current = db.prepare('SELECT balance FROM users WHERE id = ?').get(id)?.balance;
            return json(res, 200, { ok: true, balance: current, replayed: true });
          }
        }
        const amounts = [{ currency: 'USD', amount }];
        const refusal = issueLimits.check(a, amounts, { confirmed: isConfirmed(req) });
        if (refusal) return json(res, refusal.status, refusal.body);
        const award = inAdminTransaction(() => {
          const paid = addTransactionEx(id, 'admin', amount, `Admin credit by ${a.login}: ${reason}`, 'USD', reference ? { reference, onDuplicate: 'skip' } : {});
          issueLimits.record(a, amounts, 'credit');
          db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(a.login, 'credit', `user ${id} ${amount}: ${reason}`);
          return paid;
        });
        return json(res, 200, { ok: true, balance: award.balance, replayed: !award.applied });
      }
      if (body.action === 'set') {
        const result = setUserFields({ db, addTransaction, issue: issueLimits, confirmed: isConfirmed(req) }, a, target, body);
        return json(res, result.status, result.body);
      }
      if (body.action === 'revoke_sessions') {
        const revoked = revokeSessions('user_id = ?', id);
        accountRecovery.cancel(id); // Whoever is being signed out may have made the code.
        accountEmail.forget(id);
        for (const client of wss.clients) {
          if (client.userId === id) {
            try { client.close(4002, 'Sessions revoked by admin'); } catch { /* ignore */ }
          }
        }
        db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(a.login, 'revoke_sessions', `user ${id}: ${revoked} sessions`);
        return json(res, 200, { ok: true, revoked });
      }
      if (body.action === 'kick_tables') {
        removeFromLiveTables(id, 'Removed from live tables by admin');
        db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(a.login, 'kick_tables', `user ${id}`);
        return json(res, 200, { ok: true });
      }
      if (body.action === 'mute' || body.action === 'unmute') {
        db.prepare('UPDATE users SET chat_muted = ? WHERE id = ?').run(body.action === 'mute' ? 1 : 0, id);
        db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(a.login, body.action, `user ${id}${Boolean(target.chat_muted) === (body.action === 'mute') ? ' (already so)' : ' (changed)'}`);
        return json(res, 200, { ok: true });
      }
      if (body.action === 'ban' || body.action === 'unban' || body.action === 'warn') {
        const reason = cleanGrantReason(body.reason);
        if (!reason) return json(res, 400, { error: `Give a reason of ${GRANT_REASON.min}-${GRANT_REASON.max} characters` });
        return sanctions.act(res, a, target, reason, body);
      }
      if (body.action === 'resetpw') {
        if (String(body.password || '').length < 6) return json(res, 400, { error: 'Password must be at least 6 characters' });
        return await passwordTurn(async () => {
          const hashed = await hashPasswordAsync(String(body.password));
          // Either account may have changed role or been deleted while this waited.
          const actor = requireAdmin(req, res); if (!actor) return;
          const now = db.prepare('SELECT is_admin, staff_role, deleted_at FROM users WHERE id = ?').get(id);
          if (!actor.is_admin && !staffMayAct(actor, body.action, now)) return json(res, 403, { error: STAFF_REFUSED });
          if (now.deleted_at !== target.deleted_at) return json(res, 409, { error: 'This account was deleted.' });
          setPassword(id, hashed);
          revokeSessions('user_id = ?', id);
          accountEmail.forget(id);
          db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(actor.login, 'resetpw', `user ${id}`);
          return json(res, 200, { ok: true });
        });
      }
      if (body.action === 'delete' && !target.is_admin) {
        for (const entry of LIVE_TABLES.values()) {
          if (entry.table.seatOf(id)) cashOutSeat(entry.table, id, 'Account deleted by admin');
        }
        revokeSessions('user_id = ?', id);
        db.prepare('DELETE FROM tourney_regs WHERE user_id=? AND tournament_id IN (SELECT id FROM tournaments WHERE chip_economy=0)').run(id);
        academy.forget(id);
        db.prepare('DELETE FROM friends WHERE user_id = ? OR friend_id = ?').run(id, id);
        db.prepare(`UPDATE users SET banned = 1, staff_role = NULL, deleted_at = datetime('now'),
          login = ?, nick = ?, email = '' WHERE id = ?`).run(`deleted:${id}:${target.login}`, `Deleted ${id}`, id);
        for (const client of wss.clients) {
          if (client.userId === id) {
            try { client.close(4001, 'account deleted'); } catch { /* ignore */ }
          }
        }
        db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(a.login, 'delete_user', `user ${id}`);
        return json(res, 200, { ok: true, deleted: true });
      }
      return json(res, 400, { error: 'unknown action' });
    }

    if (p === '/api/admin/tables' && req.method === 'POST') {
      const a = requireAdmin(req, res); if (!a) return;
      const b = await readBody(req);
      if (db.prepare('SELECT 1 FROM tables WHERE id=? AND chip_economy=1').get(b.id || '')) return json(res, 409, { error: 'Manage Cash Chip resources through their owner workflow.' });
      if (b.delete) {
        const owned = db.prepare('SELECT * FROM tables WHERE id=?').get(b.id);
        if (owned?.owner_id) organizerBilling.stopCash({ userId: owned.owner_id, tableId: b.id });
        db.prepare('DELETE FROM organizer_spin_schedule WHERE table_id=?').run(b.id);
        db.prepare('DELETE FROM tables WHERE id = ?').run(b.id);
        db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(a.login, 'delete_table', JSON.stringify({ id: b.id, deleted: owned ?? null }));
        invalidateCash(b.id);
        return json(res, 200, { ok: true });
      }
      const parsed = parseTableConfig(b);
      if (!parsed.ok) return json(res, 400, { error: parsed.error });
      const t = parsed.value;
      const id = String(b.id || `custom-${Date.now()}`).slice(0, 60);
      // Authorize the canonical values used by the upsert. Raw request coercion
      // or a truncated ID must not select a cheaper, unrelated capability.
      const previousTable = db.prepare('SELECT * FROM tables WHERE id = ?').get(id);
      if (usageBilling && previousTable?.private) return json(res, 409, { error: 'Manage billed private resources through their owner workflow.' });
      const tableProducts = new Set([tableManagementProduct(t.game), ...(previousTable ? [tableManagementProduct(previousTable.game)] : [])]);
      for (const productId of tableProducts) if (!requireManagement(a, productId, 'admin_table_configure', res)) return;
      db.prepare(`INSERT INTO tables (id,name,game,category,sb,bb,ante,min_buyin,max_buyin,seats,speed,featured,enabled,sort)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET name=excluded.name, game=excluded.game, category=excluded.category,
        sb=excluded.sb, bb=excluded.bb, ante=excluded.ante, min_buyin=excluded.min_buyin, max_buyin=excluded.max_buyin,
        seats=excluded.seats, speed=excluded.speed, featured=excluded.featured, enabled=excluded.enabled`)
        .run(id, t.name, t.game, t.category, t.sb, t.bb, t.ante, t.min_buyin, t.max_buyin, t.seats, t.speed, t.featured, t.enabled, t.sort);
      db.prepare('UPDATE tables SET action_seconds = ? WHERE id = ?').run(t.action_seconds, id);
      invalidateCash(id);
      // A running table picks the new action length up from its next decision.
      const live = LIVE_TABLES.get(id)?.table;
      if (live) live.actionTimeMs = (t.action_seconds || ACTION_SECONDS.default) * 1000;
      db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(a.login, 'save_table',
        JSON.stringify({ id, created: !previousTable, changes: changedFields(previousTable, db.prepare('SELECT * FROM tables WHERE id = ?').get(id), TABLE_FIELDS) }));
      return json(res, 200, { ok: true, id });
    }

    if (p === '/api/admin/tables') {
      const a = requireAdmin(req, res); if (!a) return;
      return json(res, 200, { tables: db.prepare('SELECT * FROM tables ORDER BY sort').all() });
    }

    if (/^\/api\/admin\/tournaments\/[^/]+\/satellite-target$/.test(p) && req.method === 'POST') {
      const a = requireAdmin(req, res); if (!a) return;
      if (!requireManagement(a, 'tournaments-manager', 'admin_satellite_target_bind', res)) return;
      const id = decodeURIComponent(p.split('/')[4]);
      const body = await readBody(req);
      try {
        return json(res, 200, bindManagedSatelliteTarget(db, { sourceId: id, targetId: body?.target_tournament_id, actor: a.login }));
      } catch (error) {
        return json(res, error.status || 400, { error: error.message, code: error.code || 'satellite_target_invalid' });
      }
    }

    if (/^\/api\/admin\/tournaments\/[^/]+\/go-prize-tables$/.test(p) && ['GET','PUT'].includes(req.method)) {
      const a = requireAdmin(req, res); if (!a) return;
      if (req.method === 'PUT' && !requireManagement(a, 'tournaments-manager', 'admin_go_prize_tables', res)) return;
      const id = decodeURIComponent(p.split('/')[4]);
      try {
        const result = req.method === 'GET' ? goPrizeTables.read(id)
          : goPrizeTables.write({id, spec:(await readBody(req)).go_prize_tables, actor:a.login});
        return json(res,200,result);
      } catch(error) {
        return json(res,error.status || 400,{error:error.message,code:error.code || 'go_prize_tables_invalid'});
      }
    }

    if (p === '/api/admin/tournaments' && req.method === 'POST') {
      const a = requireAdmin(req, res); if (!a) return;
      const b = await readBody(req);
      const cancelCustomFlip = b.delete && b.id && db.prepare(`SELECT 1 FROM tournaments t
        WHERE t.id=? AND t.status='registering' AND t.ruleset='play_flip_go'
        AND EXISTS(SELECT 1 FROM audit_log WHERE action='save_play_flip_go' AND detail=t.id)`).get(b.id);
      if (!cancelCustomFlip && b.id && db.prepare('SELECT 1 FROM play_rotation_slots WHERE id=?').get(b.id))
        return json(res,409,{error:'This managed Play Money rotation event is immutable.'});
      if (db.prepare('SELECT 1 FROM tournaments WHERE id=? AND chip_economy=1').get(b.id || '')) return json(res, 409, { error: 'Manage Cash Chip events through their owner workflow.' });
      if (isShortDeckBounty(db.prepare('SELECT * FROM tournaments WHERE id=?').get(b.id || '')))
        return json(res,409,{error:'This Play Money event has a fixed entry and settlement schedule.'});
      if (isMysteryBattle(db.prepare('SELECT * FROM tournaments WHERE id=?').get(b.id || '')))
        return json(res,409,{error:'This Mystery Battle event has fixed Play Money rules and settlement.'});
      if (db.prepare("SELECT 1 FROM tourney_regs WHERE tournament_id=? AND entry_id LIKE 'satellite:%'").get(b.id||''))return json(res,409,{error:'This event has reserved satellite seats; its terms and target must be preserved.'});
      if (b.id && (b.delete || b.enabled === false || b.enabled === 0 || (b.status && b.status !== 'registering'))) {
        const problem = finalCancellationProblem(db.prepare('SELECT * FROM tournaments WHERE id=?').get(b.id));
        if (problem) return json(res, 409, { error: problem });
      }
      if (b.delete) {
        const event=db.prepare('SELECT * FROM tournaments WHERE id=?').get(b.id || '');
        // Refunds and the closing are saved together: an event is never refunded and still open.
        const archived = inAdminTransaction(() => {
          refundCancelledTournament(event, 'Tournament cancelled');
          if (event?.status === 'registering') refundSetupFee(event);
          // An event anyone entered or played keeps its row: its hands, payments and results are found through it.
          const keep = Boolean(event) && (usesFormatPlayWallet(event) || isShortDeckBounty(event) || hasTournamentHistory(b.id));
          if (keep)
            db.prepare("UPDATE tournaments SET enabled=0,status=CASE WHEN status IN ('registering','running') THEN 'cancelled' ELSE status END WHERE id=?").run(b.id);
          else db.prepare('DELETE FROM tournaments WHERE id = ?').run(b.id);
          db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(a.login, keep ? 'archive_tournament' : 'delete_tournament',
            keep || !event ? `${b.id}${event ? `: ${event.name}` : ''}` : JSON.stringify({ id: b.id, name: event.name, deleted: event }));
          return keep;
        });
        disposeTournamentRoom(b.id, { force: true });
        return json(res, 200, { ok: true, archived });
      }
      if (!requireManagement(a, 'tournaments-manager', 'admin_tournament_configure', res)) return;
      if (goPrizeTables.has(b.id || '')) return json(res,409,{error:'This event has exact prize tables. Create a new event to change its terms.'});
      if (b.go_prize_tables !== undefined && b.preset !== 'play_flip_go') return json(res,400,{error:'Exact Go prize tables require the Play Money Flip & Go preset.'});
      if (b.preset === 'play_short_deck_pko') {
        if (b.id && isShortDeckBounty(db.prepare('SELECT * FROM tournaments WHERE id=?').get(b.id))) return json(res, 409, { error: 'This Play Money event has a fixed entry and settlement schedule.' });
        const id = b.id || `play-short-deck-bounty-${Date.now()}`;
        const start = b.start_at || new Date(Date.now() + 3600000).toISOString();
        if (!Number.isFinite(Date.parse(start)) || Date.parse(start) <= Date.now()) return json(res, 400, { error: 'Choose a future tournament start time.' });
        const SHORT_DECK_GUARANTEE = 80000;
        const { refusal } = promiseEvent(req, a, null, { gtd: SHORT_DECK_GUARANTEE * 100, enabled: 1 }, () => db.prepare(`INSERT INTO tournaments (id,name,game,buyin,fee,gtd,start_at,status,max_players,entrants,starting_stack,blind_speed,late_reg,format,mode,bounty,ticket,enabled,ruleset,play_money)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,'play_short_deck_pko',1)
          ON CONFLICT(id) DO UPDATE SET name=excluded.name,start_at=excluded.start_at,enabled=excluded.enabled`).run(
          id, String(b.name || 'Short Deck Bounty · Play Money').slice(0, 60), 'shortdeck', 994, 86, SHORT_DECK_GUARANTEE, new Date(start).toISOString(), 'registering', 144, 0, 10000, 8, 100, 'Short Deck', 'BOUNTY', 500, '',
        ));
        if (refusal) return json(res, refusal.status, refusal.body);
        db.prepare('INSERT INTO audit_log(actor,action,detail) VALUES (?,?,?)').run(a.login, 'save_play_short_deck_pko', id);
        return json(res, 200, { ok: true, id, preset: 'play_short_deck_pko' });
      }
      if (b.preset === 'play_mystery_battle') {
        const id = b.id || `${MYSTERY_BATTLE_RULES.idPrefix}-${Date.now()}`;
        if (db.prepare('SELECT 1 FROM tournaments WHERE id=?').get(id)) return json(res,409,{error:'Tournament ID is already in use.'});
        const start = b.start_at || new Date(Date.now() + 3600000).toISOString();
        if (!Number.isFinite(Date.parse(start)) || Date.parse(start) <= Date.now()) return json(res,400,{error:'Choose a future tournament start time.'});
        const event = { gtd: MYSTERY_BATTLE_RULES.prizePool, enabled: 1, ruleset: 'play_mystery_battle', play_money: 1 };
        const { refusal } = promiseEvent(req, a, null, event, () => db.prepare(`INSERT INTO tournaments (id,name,game,buyin,fee,gtd,start_at,status,max_players,entrants,starting_stack,blind_speed,late_reg,format,mode,bounty,ticket,enabled,ruleset,play_money)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,'play_mystery_battle',1)`).run(
          id, String(b.name || 'Mystery Battle Royale · Play Money').slice(0,60), 'rush', 92, 8,
          MYSTERY_BATTLE_RULES.prizePool, new Date(start).toISOString(), 'registering',
          MYSTERY_BATTLE_RULES.entrants, 0, 1000, 1, 0, 'NLH', 'MYSTERY', 0, '',
        ));
        if (refusal) return json(res, refusal.status, refusal.body);
        db.prepare('INSERT INTO audit_log(actor,action,detail) VALUES (?,?,?)').run(a.login,'save_play_mystery_battle',id);
        return json(res,200,{ok:true,id,preset:'play_mystery_battle'});
      }
      // Public Play Money Hold'em PKO: a scheduler-filled rotation slot (public 93e1428).
      if (b.preset === 'play_holdem_pko') {
        if (!rotationEnabled || b.fill_with_bots !== true) return json(res, 400, { error: 'Enable Play Money rotation and bot fill to schedule this preset.' });
        const id = b.id || `play-rotation-pko-${Date.now()}`;
        const start = b.start_at || new Date(Date.now() + 3600000).toISOString();
        if (!Number.isFinite(Date.parse(start)) || Date.parse(start) <= Date.now()) return json(res, 400, { error: 'Choose a future tournament start time.' });
        if (db.prepare('SELECT 1 FROM tournaments WHERE id=?').get(id)) return json(res, 409, { error: 'Tournament ID is already in use.' });
        db.exec('BEGIN IMMEDIATE');
        try {
          db.prepare(`INSERT INTO tournaments (id,name,game,buyin,fee,gtd,start_at,status,max_players,entrants,starting_stack,blind_speed,late_reg,format,mode,bounty,ticket,enabled,ruleset,play_money)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,'play_holdem_pko',1)`).run(id, String(b.name || 'Hold’em PKO · Play Money').slice(0, 60), 'holdem', 100, 0, 0, new Date(start).toISOString(), 'registering', 9, 0, 1000, 1, 0, 'NLH', 'BOUNTY', 50, '');
          db.prepare('INSERT INTO play_rotation_slots(id,start_at,format) VALUES(?,?,?)').run(id, new Date(start).toISOString(), 'pko');
          db.prepare('INSERT INTO audit_log(actor,action,detail) VALUES (?,?,?)').run(a.login, 'save_play_holdem_pko', id);
          db.exec('COMMIT');
        } catch (error) { db.exec('ROLLBACK'); return json(res, error.status || 400, { error: error.message }); }
        return json(res, 200, { ok: true, id, preset: 'play_holdem_pko', bots: 'scheduler-filled' });
      }
      if (b.preset === 'play_flip_go') {
        const buyin=b.buyin ?? 100,fee=b.fee ?? 0;
        if(!Number.isSafeInteger(buyin)||buyin<1||buyin>1_000_000_000)return json(res,400,{error:'Prize contribution must be 1 to 1,000,000,000 whole Play Money per stack.'});
        if(!Number.isSafeInteger(fee)||fee<0||fee>1_000_000_000)return json(res,400,{error:'Fee must be 0 to 1,000,000,000 whole Play Money per stack.'});
        const id = b.id || `play-flip-go-${Date.now()}`;
        const capacity=b.max_players ?? 18;
        const withBots=b.fill_with_bots===true;
        if(withBots && (!rotationEnabled || capacity<12 || buyin!==100 || fee!==0))
          return json(res,400,{error:'Bot starts require the Play Money rotation, at least 12 seats, a 100 PLAY buy-in and zero fee.'});
        if(!Number.isSafeInteger(capacity)||capacity<2||capacity>5000)return json(res,400,{error:'Choose 2 to 5,000 seats per Flip flight.'});
        const guarantee=b.gtd ?? 0;
        if(!Number.isSafeInteger(guarantee)||guarantee<0||guarantee>1_000_000_000)return json(res,400,{error:'Guarantee must be 0 to 1,000,000,000 whole Play Money chips.'});
        if(goPrizeTables.hasHistory(id)||db.prepare('SELECT 1 FROM tournaments WHERE id=?').get(id))return json(res,409,{error:'Tournament ID is already in use.'});
        const start = b.start_at || new Date(Date.now() + 3600000).toISOString();
        if (!Number.isFinite(Date.parse(start)) || Date.parse(start) <= Date.now()) return json(res, 400, { error: 'Choose a future tournament start time.' });
        const promised = eventPromise(null, { gtd: guarantee, enabled: 1, ruleset: 'play_flip_go', play_money: 1 });
        const refusal = issueLimits.check(a, promised, { confirmed: isConfirmed(req) });
        if (refusal) return json(res, refusal.status, refusal.body);
        db.exec('BEGIN IMMEDIATE');
        try {
        issueLimits.record(a, promised, 'guarantee');
        db.prepare(`INSERT INTO tournaments (id,name,game,buyin,fee,gtd,start_at,status,max_players,entrants,starting_stack,blind_speed,late_reg,format,mode,bounty,ticket,enabled,ruleset,play_money)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,'play_flip_go',1)`).run(
          id, String(b.name || 'Flip & Go · Play Money').slice(0, 60), 'holdem', buyin, fee, guarantee, new Date(start).toISOString(), 'registering', capacity, 0, 1000, 8, 0, 'NLH', 'STANDARD', 0, '',
        );
        if(withBots)db.prepare('INSERT INTO play_rotation_slots(id,start_at,format) VALUES(?,?,?)').run(id,new Date(start).toISOString(),'flip');
        db.prepare('INSERT INTO audit_log(actor,action,detail) VALUES (?,?,?)').run(a.login, 'save_play_flip_go', id);
        if(b.go_prize_tables !== undefined) goPrizeTables.write({id,spec:b.go_prize_tables,actor:a.login,transactionOwned:true});
        db.exec('COMMIT');
        } catch(error) {
          db.exec('ROLLBACK');
          return json(res,error.status || 400,{error:error.message,code:error.code || 'go_prize_tables_invalid'});
        }
        return json(res, 200, { ok: true, id, preset: 'play_flip_go' });
      }
      const id = b.id || `t${Date.now()}`;
      const targetId=String(b.target_tournament_id || '').trim();
      const source=db.prepare('SELECT * FROM tournaments WHERE id=?').get(id);
      if(source && source.target_tournament_id && source.target_tournament_id!==targetId && (source.status!=='registering'||source.entrants>0))return json(res,409,{error:'Ticket targets are fixed once registration has entrants.'});
      if(targetId){
        if(source && source.target_tournament_id!==targetId && (source.status!=='registering'||source.entrants>0))return json(res,409,{error:'Ticket targets are fixed once registration has entrants.'});
        const target=db.prepare('SELECT * FROM tournaments WHERE id=?').get(targetId);
        if(b.mode!=='SATELLITE'||targetId===id||!target||!target.enabled||!target.play_money||target.chip_economy||target.private||target.ruleset||target.status!=='registering'||Date.parse(target.start_at)<=Date.now()||Date.parse(target.start_at)<=Date.parse(b.start_at))
          return json(res,400,{error:'Choose an enabled future standard Play Money target that starts after the satellite.'});
      }
      // The form sends the saved limit back; an older event may hold more than is offered now.
      const maxPlayers = source && b.max_players === source.max_players
        ? (isFlipGo(source) ? source.max_players : Math.min(source.max_players, MAX_TOURNAMENT_PLAYERS))
        : playerLimit(b.max_players);
      if (maxPlayers === null) return json(res, 400, { error: PLAYER_LIMIT_ERROR });
      if (b.table_size !== undefined && ![6, 8, 9].includes(b.table_size)) return json(res, 400, { error: 'Use 6, 8 or 9 seats per table.' });
      const guarantee = toStrictInt(b.gtd ?? 0, { min: 0, max: 1e13 });
      const typedEntrants = toStrictInt(b.entrants ?? 0, { min: 0, max: 1e6 });
      if (guarantee === null || typedEntrants === null) return json(res, 400, { error: 'The guarantee and the number of entrants must be whole numbers of zero or more.' });
      const event = { ...source, gtd: guarantee, buyin: Number(b.buyin) || 0, fee: Number(b.fee) || 0,
        entrants: !source ? typedEntrants : ['completed', 'cancelled'].includes(source.status) ? 0 : source.entrants, // As saved below: a reopened event starts its count again.
        status: source?.status === 'running' ? 'running' : b.status || 'registering', // As saved below: this form cannot stop a running event.
        enabled: b.enabled === false || b.enabled === 0 ? 0 : 1, play_money: b.play_money || targetId ? 1 : 0 };
      // Refused here, before anything below changes the event's room.
      const early = issueLimits.check(a, eventPromise(source, event), { confirmed: isConfirmed(req) });
      if (early) return json(res, early.status, early.body);
      // Keep the limit check first. Reject before changing the room or recording any issuance.
      if (source && guarantee !== source.gtd && guaranteeLocked(source)) {
        return json(res, 409, { error: 'The guarantee is locked after entry or the start of play.' });
      }
      if (b.table_size !== undefined) {
        const current = db.prepare('SELECT table_size,status FROM tournaments WHERE id=?').get(id);
        if (current && current.table_size !== b.table_size) {
          if (current.status === 'running') return json(res, 409, { error: 'Cannot resize a running tournament.' });
          if (current.status === 'registering') disposeTournamentRoom(id);
        }
      }
      if (usageBilling && db.prepare('SELECT 1 FROM tournaments WHERE id=? AND private=1').get(id)) return json(res, 409, { error: 'Reschedule private events through the owner billing workflow.' });
      const prev = db.prepare('SELECT * FROM tournaments WHERE id=?').get(id);
      if (prev && (usesFormatPlayWallet(prev) || isShortDeckBounty(prev))
        && ['completed','cancelled'].includes(prev.status) && ['registering','running'].includes(b.status || 'registering'))
        return json(res,409,{error:'Create a new tournament ID for a finished format event.'});
      const rules = reloadRules({...prev, ...b});
      const hasReloads = Object.values(rules).some(Boolean);
      if (hasReloads && (b.mode ?? prev?.mode) === 'SATELLITE')
        return json(res, 400, { error: 'Satellites do not support re-entry, rebuys or add-ons.' });
      if (prev && prev.status !== 'registering' && Object.keys(rules).some((k) => (prev[k] ?? 0) !== rules[k]))
        return json(res, 400, { error: 'Reload rules are locked once registration closes.' });
      if (bountyMode(b) && ![b.buyin, b.fee ?? 0, b.bounty ?? 0].every(n =>
        Number.isSafeInteger(Number(n)) && Number(n) >= 0 && Number(n) <= 9_000_000_000)
        || bountyMode(b) && Number(b.bounty || 0) > Number(b.buyin)) {
        return json(res, 400, { error: 'Use whole entry amounts and a bounty within the buy-in.' });
      }
      if ((bountyMode(prev) || bountyMode(b)) && prev && houseEventHadHumans(id)
        && (prev.mode !== b.mode || prev.buyin !== Number(b.buyin) || prev.fee !== Number(b.fee || 0)
          || prev.bounty !== Number(b.bounty || 0) || prev.status !== (b.status || 'registering'))) {
        return json(res, 409, { error: 'Funded bounty event terms cannot change after entry.' });
      }
      const { refusal } = promiseEvent(req, a, prev, event, () => db.prepare(`INSERT INTO tournaments (id,name,game,buyin,fee,gtd,start_at,status,max_players,entrants,starting_stack,blind_speed,late_reg,format,mode,bounty,ticket,enabled)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET name=excluded.name, game=excluded.game, buyin=excluded.buyin, fee=excluded.fee, gtd=excluded.gtd,
        start_at=excluded.start_at, status=CASE WHEN tournaments.status='running' THEN 'running' ELSE excluded.status END,
        max_players=excluded.max_players,
        entrants=CASE WHEN tournaments.status NOT IN ('registering','running') AND excluded.status IN ('registering','running')
          THEN (SELECT COUNT(*) FROM tourney_regs r WHERE r.tournament_id=tournaments.id) ELSE tournaments.entrants END,
        starting_stack=excluded.starting_stack, blind_speed=excluded.blind_speed, late_reg=excluded.late_reg,
        format=excluded.format, mode=excluded.mode, bounty=excluded.bounty, ticket=excluded.ticket, enabled=excluded.enabled`)
        .run(id, b.name || 'New Tournament', b.game || 'holdem', Number(b.buyin) || 0, Number(b.fee) || 0,
          guarantee, b.start_at || new Date().toISOString(), b.status || 'registering',
          maxPlayers, typedEntrants, Number(b.starting_stack) || 10000,
          Number(b.blind_speed) || 8, Number(b.late_reg ?? 90) || 0, b.format || 'NLH', b.mode || 'STANDARD',
          Number(b.bounty) || 0, b.ticket || '', b.enabled === false || b.enabled === 0 ? 0 : 1));
      if (refusal) return json(res, refusal.status, refusal.body);
      if (b.table_size !== undefined) db.prepare('UPDATE tournaments SET table_size=? WHERE id=?').run(b.table_size, id);
      saveBreakSettings(id, b);
      configureReloads(id, rules, 0);
      // An edit keeps the live entrant count and a running event's status (only the
      // entry ledger moves those); reopening a finished event counts only its real
      // registrations, never the old run's field. Disabling a registering event cancels it: refund its entries.
      const saved = db.prepare('SELECT * FROM tournaments WHERE id=?').get(id);
      if (['completed', 'cancelled'].includes(prev?.status) && ['registering', 'running'].includes(saved.status))
        disposeTournamentRoom(id, { force: true });
      if (!saved.enabled && saved.status === 'registering') refundCancelledTournament(saved, 'Tournament cancelled');
      db.prepare('UPDATE tournaments SET target_tournament_id=?,play_money=? WHERE id=?').run(targetId||null,b.play_money||targetId?1:0,id);
      db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(a.login, 'save_tournament', JSON.stringify({ id, name: saved.name, created: !prev,
        changes: changedFields(prev, db.prepare('SELECT * FROM tournaments WHERE id=?').get(id), TOURNAMENT_FIELDS) }));
      return json(res, 200, { ok: true, id });
    }

    if (p === '/api/admin/tournaments') {
      const a = requireAdmin(req, res); if (!a) return;
      const tournaments = db.prepare(`SELECT t.*, s.format AS managed_rotation_format
        FROM tournaments t LEFT JOIN play_rotation_slots s ON s.id=t.id ORDER BY t.start_at`).all();
      return json(res, 200, { tournaments: tournaments.map(t => ({ ...t, guaranteeLocked: guaranteeLocked(t) })), paidFlipEnabled:process.env.GGPOKER_FLIP_LIVE_ENABLED==='1' });
    }

    if (p === '/api/admin/banners' && req.method === 'POST') {
      const a = requireAdmin(req, res); if (!a) return;
      const b = await readBody(req);
      if (b.delete) {
        const deleted = db.prepare('SELECT * FROM banners WHERE id = ?').get(b.id) ?? null;
        db.prepare('DELETE FROM banners WHERE id = ?').run(b.id);
        db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(a.login, 'delete_banner', JSON.stringify({ id: b.id, deleted }));
        return json(res, 200, { ok: true });
      }
      const parsed = parseBanner(b);
      if (parsed.error) return json(res, 400, { error: parsed.error });
      const banner = parsed.value;
      const previous = b.id ? db.prepare('SELECT * FROM banners WHERE id = ?').get(b.id) : null;
      const returning = b.putBack === true && !previous && Number.isSafeInteger(Number(b.id)) && Number(b.id) > 0; // A deleted promotion comes back under its own number.
      if (b.id && !previous && !returning) return json(res, 404, { error: 'not found' });
      const values = [banner.slot, banner.title, banner.subtitle, banner.image, banner.link, banner.enabled, banner.sort];
      let id = previous?.id;
      if (previous) db.prepare('UPDATE banners SET slot=?,title=?,subtitle=?,image=?,link=?,enabled=?,sort=? WHERE id=?').run(...values, id);
      else id = Number(db.prepare('INSERT INTO banners (id,slot,title,subtitle,image,link,enabled,sort) VALUES (?,?,?,?,?,?,?,?)').run(returning ? Number(b.id) : null, ...values).lastInsertRowid);
      db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(a.login, 'save_banner',
        JSON.stringify({ id, title: banner.title, created: !previous, changes: changedFields(previous, banner, Object.keys(banner)) }));
      return json(res, 200, { ok: true, id });
    }

    if (p === '/api/admin/banners') {
      const a = requireAdmin(req, res); if (!a) return;
      return json(res, 200, { banners: db.prepare('SELECT * FROM banners ORDER BY slot, sort').all() });
    }

    if (p === '/api/admin/missions' && req.method === 'POST') {
      const a = requireAdmin(req, res); if (!a) return;
      const b = await readBody(req);
      if (b.delete) {
        const deleted = db.prepare('SELECT * FROM missions WHERE id = ?').get(b.id) ?? null;
        db.prepare('DELETE FROM missions WHERE id = ?').run(b.id);
        db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(a.login, 'delete_mission', JSON.stringify({ id: b.id, deleted }));
        return json(res, 200, { ok: true });
      }
      if (b.reset) {
        const again = db.prepare('SELECT * FROM missions WHERE id = ?').get(b.id); // Everyone can claim it once more.
        const { refusal } = issueLimits.promise({ actor: a, amounts: missionPromise(db, null, again), source: 'mission', confirmed: isConfirmed(req) },
          () => db.prepare("DELETE FROM player_claims WHERE kind = 'mission' AND period_key LIKE ?").run(`mission:${b.id}:%`));
        if (refusal) return json(res, refusal.status, refusal.body);
        db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(a.login, 'reset_mission', String(b.id));
        return json(res, 200, { ok: true });
      }
      const parsed = parseMission(b);
      if (parsed.error) return json(res, 400, { error: parsed.error });
      const mission = parsed.value;
      const missionId = b.id || `m${Date.now()}`;
      const previous = db.prepare('SELECT * FROM missions WHERE id = ?').get(missionId);
      const { refusal } = issueLimits.promise({ actor: a, amounts: missionPromise(db, previous, mission), source: 'mission', confirmed: isConfirmed(req) }, () => db.prepare(`INSERT INTO missions (id,title,description,goal,reward,reward_kind,active,sort)
        VALUES (?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET title=excluded.title, description=excluded.description, goal=excluded.goal,
        reward=excluded.reward, reward_kind=excluded.reward_kind, active=excluded.active, sort=excluded.sort`)
        .run(missionId, mission.title, mission.description, mission.goal, mission.reward, mission.reward_kind, mission.active, mission.sort));
      if (refusal) return json(res, refusal.status, refusal.body);
      db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(a.login, 'save_mission',
        JSON.stringify({ id: missionId, title: mission.title, created: !previous, changes: changedFields(previous, mission, Object.keys(mission)) }));
      return json(res, 200, { ok: true });
    }

    if (p === '/api/admin/missions') {
      const a = requireAdmin(req, res); if (!a) return;
      const defs = db.prepare('SELECT * FROM missions ORDER BY sort').all();
      return json(res, 200, { missions: defs.map((m) => ({
        ...m,
        progress: db.prepare("SELECT COUNT(*) c FROM player_claims WHERE kind = 'mission' AND period_key LIKE ? AND claimed = 1").get(`mission:${m.id}:%`).c,
        claimed: db.prepare("SELECT COUNT(*) c FROM player_claims WHERE kind = 'mission' AND period_key LIKE ? AND claimed = 1").get(`mission:${m.id}:%`).c > 0,
      })) });
    }

    if (p.startsWith('/api/admin/live/') && p.endsWith('/close') && req.method === 'POST') {
      const a = requireAdmin(req, res); if (!a) return;
      const id = p.split('/')[4];
      const entry = LIVE_TABLES.get(id);
      if (!entry) return json(res, 404, { error: 'not running' });
      closeLiveTable(id, 'Table closed by admin');
      if (entry.table.cfg.tournamentId) CUSTOM_CFG.delete(id);
      db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(a.login, 'close_table', id);
      return json(res, 200, { ok: true });
    }

    if (await handleAdminSettingsRoute(req, res, url)) return;

    if (p === '/api/admin/stuck-flows' && req.method === 'GET') {
      const a = requireAdmin(req, res); if (!a) return;
      return json(res, 200, listStuckFlows(db, Date.now()));
    }

    if (handleAdminAuditRoute(req, res, url)) return;

    if (handleAdminTransactionsRoute(req, res, url)) return;

    if (p === '/api/admin/chat' && req.method === 'POST') {
      const a = requireAdmin(req, res); if (!a) return;
      const b = await readBody(req);
      const sender = requireAdmin(req, res); if (!sender) return; // The role may have been taken away while the body arrived.
      if (!sender.is_admin && sender.chat_muted) return json(res, 403, { error: 'Chat is muted for this account, so it cannot announce.' });
      const announcement = String(b.message || '').slice(0, 500);
      if (!announcement.trim()) return json(res, 400, { error: 'empty' });
      db.prepare('INSERT INTO chat_messages (user_id,nick,channel,message) VALUES (?,?,?,?)').run(a.id, a.nick, String(b.channel || 'lobby').slice(0, 30), announcement);
      db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(a.login, 'announcement', announcement);
      return json(res, 200, { ok: true });
    }

    /* ---------------- static ---------------- */
    if (p.startsWith('/api/')) return json(res, 404, { error: 'not found' });

    // A club's own link carries the club's name in its page head and install manifest. Only those two
    // files read the club's profile, so a profile that cannot be read never takes other files offline.
    let clubSlug = null;
    if ((req.method === 'GET' || req.method === 'HEAD') && !p.startsWith('/assets/') && p !== '/healthz') {
      const hostTenant = parseTenantHost(req.headers.host, tenantSubdomains.baseDomain);
      if (hostTenant.kind === 'casino' && hostTenant.subdomain) {
        const slugRedirect = tenantSubdomains.resolveSlugRedirect(hostTenant.subdomain);
        if (slugRedirect) {
          const target = `${slugRedirect.url}${url.pathname}${url.search || ''}`;
          res.writeHead(302, { ...SECURITY_HEADERS, location: target, 'cache-control': 'no-store' });
          return res.end();
        }
        clubSlug = hostTenant.subdomain;
      }
    }
    const clubSiteFor = () => (clubSlug ? tenantSubdomains.describeClubSite(clubSlug) : null);
    const sendClubSite = ({ headers, body }) => {
      res.writeHead(200, { ...headers, 'content-length': Buffer.byteLength(body) });
      return res.end(req.method === 'HEAD' ? undefined : body);
    };

    const isFile = (candidate) => !!candidate && fs.existsSync(candidate) && fs.statSync(candidate).isFile();
    const clubManifest = p === '/manifest.webmanifest' ? clubSiteFor() : null;
    if (clubManifest) {
      const manifestFile = [path.join(DIST, 'manifest.webmanifest'), path.join(PUBLIC, 'manifest.webmanifest')].find(isFile);
      if (manifestFile) return sendClubSite(CLUB_SITE.manifest(manifestFile, clubManifest));
    }
    let file = null;
    const sitePoster = path.join(DATA_DIR, 'branding', 'startup-portrait.png');
    if (p === '/assets/brand/openpoker-intro.png' && isFile(sitePoster)) {
      file = sitePoster;
    } else if (p.startsWith('/assets/')) {
      for (const base of [path.join(PUBLIC, 'assets'), path.join(DIST, 'assets')]) {
        const cand = resolveInside(base, p.slice('/assets/'.length));
        if (isFile(cand)) { file = cand; break; }
      }
    } else if (fs.existsSync(DIST)) {
      const cand = resolveInside(DIST, p === '/' ? 'index.html' : /^\/openpoker\/?$/.test(p) ? 'openpoker.html' : p.slice(1));
      if (isFile(cand)) file = cand;
      else if (!path.extname(p)) file = path.join(DIST, 'index.html');
    }
    if (!file && fs.existsSync(path.join(PUBLIC, 'index.html'))) file = path.join(PUBLIC, 'index.html');
    const clubPage = file && path.basename(file) === 'index.html' && isFile(file) ? clubSiteFor() : null;
    if (clubPage) return sendClubSite(CLUB_SITE.page(file, clubPage));
    if (file && fs.existsSync(file)) return serveFile(req, res, file);
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not found');
  } catch (err) {
    if (err && err.status) return json(res, err.status, { error: err.message, ...(err.code ? { code: err.code } : {}) });
    if (err instanceof URIError) return json(res, 400, { error: 'This address could not be read.' });
    console.error('api error', p, err);
    json(res, 500, { error: 'internal error' });
  }
});

/* ------------------------------------------------------------------ */
/* WebSocket                                                           */
/* ------------------------------------------------------------------ */

const openSockets = createSocketCounter();
const wss = new WebSocketServer({
  server,
  path: '/ws',
  handleProtocols: protocols => protocols.has('dangg.v1') ? 'dangg.v1' : false,
  maxPayload: 16 * 1024,
  verifyClient: (info, cb) => {
    if (!URL.parse(info.req.url, 'http://localhost')) return cb(false, 400, 'Invalid request URL');
    const clientKey = abuseClientKey(info.req);
    if (clientKey && openSockets.full(clientKey)) return cb(false, 429, 'Too Many Requests');
    if (originAllowed(info.req)) cb(true);
    else cb(false, 403, 'Forbidden');
  },
});

const stopHeartbeat = startHeartbeat(wss);
dropSlowReaders(wss);

wss.on('connection', (ws, req) => {
  // Connection errors are logged here; ws closes the connection itself.
  ws.on('error', (err) => console.error('ws connection error', err?.message || err));
  const clientKey = abuseClientKey(req);
  if (clientKey) { openSockets.opened(clientKey); ws.on('close', () => openSockets.closed(clientKey)); }
  const budget = createMessageBudget();
  const url = URL.parse(req.url, 'http://localhost');
  if (!url) { ws.close(1008, 'Invalid request URL'); return; }
  // Browser WebSocket cannot set Authorization. Only the fixed protocol is echoed.
  const protocols = String(req.headers['sec-websocket-protocol'] || '').split(',').map(p => p.trim());
  const headerToken = tokenFrom(req, { allowCookie: false });
  const protocolToken = (ws.protocol === 'dangg.v1' && protocols.find(p => p.startsWith('auth.'))?.slice(5)) || null;
  const token = headerToken || protocolToken || tokenFrom(req);
  const user = userByToken(token);
  if (user && user.banned) { ws.close(4003, 'account locked'); return; }
  ws.userId = user ? user.id : null;
  if (user) trackSessionConnection(token, ws, () => ws.close(4001, 'session ended'));
  ws.nick = user ? user.nick : 'Guest';
  // For SHARED_SEATS: kept with this connection only.
  ws.network = requestIp(req) ? clientKey : null; // Behind an unknown proxy everyone would look alike.
  ws.browser = String(req.headers['user-agent'] || '').slice(0, 160);
  ws.tables = new Set();

  ws.send(JSON.stringify({ type: 'hello', userId: ws.userId, nick: ws.nick }));

  ws.on('message', (raw) => {
    try {
      if (ws.readyState === ws.OPEN) handleWsMessage(ws, raw);
    } catch (e) { console.error('ws handler', e); }
  });

  function handleWsMessage(ws, raw) {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { /* counted below, then ignored */ }
    const verdict = budget.spend(msg?.type);
    if (verdict === 'close') { ws.close(1008, 'too many messages'); return; }
    if (verdict === 'warn') ws.send(JSON.stringify({ type: 'error', error: 'Too many actions at once. Wait a few seconds.' }));
    if (verdict !== 'ok' || !msg) return;
    if (ws.userId) {
      const active = db.prepare('SELECT id FROM users WHERE id = ? AND deleted_at IS NULL AND banned = 0').get(ws.userId);
      if (!active) {
        try { ws.close(4001, 'account unavailable'); } catch { /* ignore */ }
        return;
      }
    }
    if (startupMaintenance()) return ws.send(JSON.stringify({ type: 'error', error: 'Server is starting; reconnect shortly.' }));
    const financialTable = LIVE_TABLES.get(msg.tableId)?.table;
    if (financialTable?.financialError) return ws.send(JSON.stringify({ type: 'error', error: 'This table is paused for chip reconciliation.' }));
    if (msg.type === 'reserve_seat' || msg.type === 'cancel_reservation') {
      const entry = LIVE_TABLES.get(msg.tableId);
      if (!entry || !ws.userId) return;
      const table = entry.table;
      if (msg.type === 'cancel_reservation') {
        table.cancelReservation(ws.userId);
        notifyWaitlist(msg.tableId);
        broadcastState(table);
        return;
      }
      if (clubBlocksTable(tableRow(msg.tableId),ws.userId)) return ws.send(JSON.stringify({type:'error',error:'Club membership required.'}));
      if (table.tournament || table.spin) return ws.send(JSON.stringify({ type: 'error', error: 'seats are assigned at this table' }));
      const seatIndex = toInt(msg.seat, { min: 0, max: table.cfg.seats - 1 }) ?? -1;
      const occupant = table.seats[seatIndex]?.player;
      if (publicCash(table.cfg) && occupant?.isBot && !table.handInProgress() &&
          !table.seatOf(ws.userId) && !waitingFor(waitState, table.cfg)) table.stand(occupant.id);
      const res = table.reserveSeat(seatIndex, ws.userId);
      if (!res.ok) return ws.send(JSON.stringify({ type: 'error', error: res.error }));
      ws.send(JSON.stringify({ type: 'seat_reserved', tableId: msg.tableId, seat: res.seat, until: res.until }));
      broadcastState(table);
      return;
    }
    if (msg.type === 'join_table') {
      if (isBattleRoyale(tableRow(msg.tableId)?.game)) {
        return ws.send(JSON.stringify({ type: 'error', error: BATTLE_ROYALE_UNAVAILABLE }));
      }
      const table = getLiveTable(msg.tableId);
      if (!msg.observe && ws.userId && (!table || table.tournament?.mode === 'SATELLITE' || table.tournament?.phaseType === 'day1') &&
          recoverFlightResult(ws, msg.tableId, table?.cfg.tournamentId)) return;
      if (!table) {
        // Only a known retired flight can redirect, and only to the caller's own seat.
        if (!msg.observe && ws.userId) {
          for (const [id, room] of TOURNAMENT_ROOMS) {
            if (room.retiredFlights.has(msg.tableId) && recoverTournamentFinish(ws, room, msg.tableId)) return;
            const redirect = room.redirectFromRetiredFlight(msg.tableId, ws.userId);
            if (redirect && canViewTournament(id, ws.userId)) return ws.send(JSON.stringify(redirect));
          }
        }
        if (typeof msg.tableId === 'string' && msg.tableId.startsWith('tourney-')) {
          const cancelled = db.prepare(`SELECT t.id, f.former_seats FROM cancelled_flights f JOIN tournaments t
            ON t.id=f.tournament_id AND t.run_id=f.run_id WHERE f.table_id=? AND t.status='completed'`).get(msg.tableId);
          if (cancelled && (canViewTournament(cancelled.id, ws.userId) || (ws.userId && JSON.parse(cancelled.former_seats).includes(ws.userId)))) {
            return ws.send(JSON.stringify({ type: 'tournament_cancelled', tableId: msg.tableId }));
          }
        }
        return ws.send(JSON.stringify({ type: 'error', error: 'table not found' }));
      }
      if (table.cfg.tournamentId && !canViewTournament(table.cfg.tournamentId, ws.userId)) return ws.send(JSON.stringify({ type: 'error', error: 'table not found' }));
      const entry = LIVE_TABLES.get(msg.tableId);
      if (msg.statePatches === true) ws.statePatches ||= new Map();
      // ensure there is a seat for the human
      const u = db.prepare('SELECT * FROM users WHERE id = ? AND deleted_at IS NULL AND banned = 0').get(ws.userId);
      if (!u) return ws.send(JSON.stringify({ type: 'error', error: 'login required' }));
      // A cash reconnect whose seat is gone (cashed out while away) watches; it never buys in again
      // unasked. A tournament seat may have moved: that reconnect goes on to the redirect below.
      if (!table.seatOf(u.id) && clubBlocksTable(tableRow(msg.tableId),u.id)) return ws.send(JSON.stringify({type:'error',error:'Club membership required.'}));
      const rejoinedEmpty = !msg.observe && msg.rejoin === true && !table.tournament && !table.seatOf(ws.userId);
      // A Rush move may have seated the player at another table of the pool before this tab
      // heard of it: follow them there instead of watching the old table.
      const movedTo = rejoinedEmpty ? rushSeatElsewhere([...LIVE_TABLES.values()].map((e) => e.table), table, ws.userId) : null;
      if (movedTo) {
        const stack = movedTo.seatOf(ws.userId).player.stack;
        return ws.send(JSON.stringify({ type: 'rush_move', tableId: movedTo.cfg.id, stack }));
      }
      const watchOnly = msg.observe || rejoinedEmpty;
      if (watchOnly) {
        // Watching is read-only: never seed bots, start a hand or take a seat.
        entry.clients.add(ws);
        ws.tables.add(msg.tableId);
        ws.send(JSON.stringify({ type: 'joined', tableId: msg.tableId, seat: null, observe: true }));
        // A reconnect may find a replaced table: check its quote again, so the notice the player
        // sees (and later confirms) describes this table, not the one before the drop.
        const reconnectQuote = msg.quotedRake ?? quoteFor(waitState, msg.tableId, u.id);
        const rakeHold = rejoinedEmpty && reconnectQuote && !table.spin ? rakeNoticeFor(table, reconnectQuote) : null;
        if (rakeHold) ws.send(JSON.stringify({ type: 'rake_notice', tableId: msg.tableId, ...rakeHold }));
        chatService.sendHistory(ws, msg.tableId);
        broadcastState(table);
        return;
      }
      const seated = table.seatOf(u.id);
      if (seated) {
        // Reconnect (or a second window): the seat and stack are still here.
        seated.player.disconnected = false;
        seated.player.disconnectedAt = 0;
        if (seated.player.away) {
          // Back from a dropped connection (or seated in absence at a tournament start): sit back
          // in, unless the player had chosen to sit out before dropping.
          const choice = seated.player.awayChoice;
          seated.player.away = false;
          seated.player.awayChoice = undefined;
          seated.player.missedTurns = 0;
          if (shouldSitBackIn(choice)) table.requestSitOut(u.id, false);
        }
      } else {
        if (table.tournament) {
          // Tournament seats are only handed out by /play, which checks the registration.
          // A flight can move a player between tables; a stale link follows them.
          const room = TOURNAMENT_ROOMS.get(table.cfg.tournamentId);
          const actual = room?.tableOf(u.id);
          if (actual && actual.cfg.id !== msg.tableId) {
            const stack = actual.seatOf(u.id)?.player?.stack || 0;
            return ws.send(JSON.stringify({
              type: 'table_move', tableId: actual.cfg.id, from: msg.tableId,
              reason: 'redirect', index: room.flightIndexOf(actual.cfg.id), stack,
            }));
          }
          if (room && !actual && recoverTournamentFinish(ws, room, msg.tableId)) return;
          entry.clients.add(ws);
          ws.tables.add(msg.tableId);
          ws.send(JSON.stringify({ type: 'joined', tableId: msg.tableId, seat: null, observe: true }));
          chatService.sendHistory(ws, msg.tableId);
          broadcastState(table);
          return;
        }
        if (getSetting('maintenance', false) && !u.is_admin) {
          return ws.send(JSON.stringify({ type: 'error', error: 'Tables are closed for maintenance' }));
        }
        // A seat request carries the rake the player was shown: a Club card's quote, or the notice a
        // buy-in confirmed. A player taking a seat they waited for comes from the offer's plain table
        // link, so the quote they joined the queue with stands in. If the table now takes more (the
        // default rose and the idle table restarted, again), watch and say why rather than seat the
        // player at terms they never saw.
        const shownQuote = msg.quotedRake ?? quoteFor(waitState, msg.tableId, u.id);
        const rakeHold = shownQuote && !table.spin ? rakeNoticeFor(table, shownQuote) : null;
        if (rakeHold) {
          entry.clients.add(ws);
          ws.tables.add(msg.tableId);
          ws.send(JSON.stringify({ type: 'joined', tableId: msg.tableId, seat: null, observe: true }));
          ws.send(JSON.stringify({ type: 'rake_notice', tableId: msg.tableId, ...rakeHold }));
          chatService.sendHistory(ws, msg.tableId);
          broadcastState(table);
          return;
        }
        const held = heldSeatFor(msg.tableId, u.id);
        const hasRoom = held || evictableBotSeat(table) || table.freeSeatFor(u.id);
        if (!hasRoom) {
          // The seat offer will open the plain table link: the place keeps the quote the player queued with.
          let queued;
          try {
            queued = waitlistJoin(msg.tableId, u.id, table.spin ? null : msg.quotedRake);
          } catch (err) {
            if (!(err instanceof WaitlistNotSavedError)) throw err;
            console.error('waitlist join', err);
            return ws.send(JSON.stringify({ type: 'error', error: WAITLIST_NOT_SAVED }));
          }
          if (queued.status !== 'queued') {
            const error = queued.status === 'full' ? 'The waiting list is full' : 'You are on too many waiting lists';
            return ws.send(JSON.stringify({ type: 'error', error }));
          }
          entry.clients.add(ws);
          ws.tables.add(msg.tableId);
          ws.send(JSON.stringify({ type: 'joined', tableId: msg.tableId, seat: null, observe: true, waitlist: queued.position }));
          chatService.sendHistory(ws, msg.tableId);
          ws.send(JSON.stringify({ type: 'waitlist', position: queued.position, tableId: msg.tableId }));
          broadcastState(table);
          return;
        }
        const buyin = toInt(msg.buyin) || table.cfg.min_buyin;
        let res = seatHuman(table, u, buyin, held ? held.seat : msg.seat, msg.waitForBlinds === true, msg.spinInsurance === true);
        if (!res.ok && msg.seat != null && !held) res = seatHuman(table, u, buyin, null, msg.waitForBlinds === true, msg.spinInsurance === true);
        if (!res.ok) {
          // No seat (too few chips, or the host has not started the table): show the table with the
          // reason, not an empty felt. A player who was already watching keeps watching.
          if (!entry.clients.has(ws)) {
            entry.clients.add(ws);
            ws.tables.add(msg.tableId);
            ws.send(JSON.stringify({ type: 'joined', tableId: msg.tableId, seat: null, observe: true }));
            chatService.sendHistory(ws, msg.tableId);
            broadcastState(table);
          }
          return ws.send(JSON.stringify({ type: 'error', error: res.error }));
        }
        // Taking the held seat consumes the offer; any other seat just leaves the queue.
        if (held) setWaitlist(held.state);
        waitlistLeave(msg.tableId, u.id);
      }
      // Fill part of the table with bots, always leaving the choice of seats to humans; no
      // bot sits down while anyone is waiting for this table or its group.
      if (!usesOrganizerChips(table)) {
        const waiting = waitingFor(waitState, table.cfg);
        if (publicCash(table.cfg)) seedCashBots(table, waiting);
        else {
          const bots = botFillCount(table, waiting);
          if (bots) table.fillBots(bots);
        }
      }
      entry.clients.add(ws);
      ws.tables.add(msg.tableId);
      table.maybeStart();
      ws.send(JSON.stringify({ type: 'joined', tableId: msg.tableId, seat: table.seatOf(u.id)?.index ?? null, userId: u.id }));
      chatService.sendHistory(ws, msg.tableId);
      broadcastState(table);
      return;
    }
    if (msg.type === 'option') {
      const entry = LIVE_TABLES.get(msg.tableId);
      if (!entry) return;
      // Table options belong to the players at the table, not to watchers.
      if (!entry.table.seatOf(ws.userId)) {
        return ws.send(JSON.stringify({ type: 'error', error: 'Take a seat to change table options' }));
      }
      const badFlag = invalidOptionFlag(msg);
      if (badFlag) return ws.send(JSON.stringify({ type: 'error', error: `Invalid value for ${badFlag}` }));
      if (msg.straddle != null) {
        // A table-wide rule: only the table's host may change it, never any seated player.
        const ownerId = entry.table.cfg.owner_id;
        if (!ownerId || Number(ownerId) !== Number(ws.userId)) {
          return ws.send(JSON.stringify({ type: 'error', error: 'Only the table host can change straddles' }));
        }
        const productId = tableManagementProduct(entry.table.cfg.game);
        if (!entry.table.cfg.play_money && !managementPolicy.check({ id: ws.userId }, productId, 'host_straddle_configure').can_manage) {
          return ws.send(JSON.stringify({ type: 'error', ...managementPolicy.error(productId) }));
        }
        const res = entry.table.setStraddle(!!msg.straddle);
        if (!res.ok) ws.send(JSON.stringify({ type: 'error', error: res.error }));
      }
      if (msg.autoMuck != null) entry.table.setAutoMuck(ws.userId, !!msg.autoMuck);
      if (msg.autoReduceBB !== undefined && !entry.table.tournament && !entry.table.spin) {
        const t = entry.table;
        const res = setAutoReduce({ player: t.seatOf(ws.userId).player, value: msg.autoReduceBB === null ? null : toInt(msg.autoReduceBB), minBuyin: t.cfg.min_buyin, maxBuyin: t.cfg.max_buyin, bb: t.bb });
        if (!res.ok) ws.send(JSON.stringify({ type: 'error', error: res.error }));
      }
      if (msg.autoStraddle != null) entry.table.setAutoStraddle(ws.userId, !!msg.autoStraddle);
      if (msg.waitForBlinds != null) entry.table.setWaitForBlinds(ws.userId, !!msg.waitForBlinds);
      for (const kind of RESERVATION_KINDS.filter((k) => msg[k] != null)) {
        const res = entry.table.setReservation(ws.userId, kind, !!msg[kind]);
        if (!res.ok) ws.send(JSON.stringify({ type: 'error', error: res.error }));
      }
      if (msg.insurance != null) {
        const res = entry.table.setInsurance(ws.userId, !!msg.insurance);
        if (!res.ok) ws.send(JSON.stringify({ type: 'error', error: res.error }));
      }
      if (msg.runItAsk != null) {
        const res = entry.table.setRunItAsk(ws.userId, !!msg.runItAsk);
        if (!res.ok) ws.send(JSON.stringify({ type: 'error', error: res.error }));
      }
      if (Object.prototype.hasOwnProperty.call(msg, 'runPref')) {
        const res = entry.table.setRunPref(ws.userId, msg.runPref);
        if (!res.ok) ws.send(JSON.stringify({ type: 'error', error: res.error }));
      }
      broadcastState(entry.table);
      return;
    }
    if (msg.type === 'leave_table') {
      const entry = LIVE_TABLES.get(msg.tableId);
      let exitSummary = null;
      if (entry) {
        entry.clients.delete(ws);
        ws.tables.delete(msg.tableId);
        ws.statePatches?.delete(msg.tableId);
        const table = entry.table;
        const hadSeat = !!table.seatOf(ws.userId);
        // Another window of the same player may still be showing this table.
        if (hadSeat && !hasLiveSocket(entry, ws.userId)) {
          if (table.progressiveBounty && !table.tournament.winner) {
            const player = table.seatOf(ws.userId).player;
            Object.assign(player,awayChanges(player,{live:table.handInProgress()}));
          } else {
            const player = table.seatOf(ws.userId).player;
            cashOutSeat(table, ws.userId, `Cash-out ${table.cfg.name}`);
            if (msg.acknowledge === true) exitSummary = exitReceipt(table, ws.userId, player);
          }
          notifyWaitlist(msg.tableId);
        } else if (!hadSeat && !hasLiveSocket(entry, ws.userId)) {
          // Leaving the page is not leaving the queue while another tab of the player still shows the table.
          waitlistLeave(msg.tableId, ws.userId);
        }
        broadcastState(table);
      }
      if (msg.acknowledge === true) ws.send(JSON.stringify({ type: 'table_left', tableId: msg.tableId, exitSummary }));
      return;
    }
    if (msg.type === 'timebank') {
      const entry = LIVE_TABLES.get(msg.tableId);
      if (!entry) return;
      const table = entry.table;
      const res = table.actor === ws.userId && !clockLowEnough({ endsAt: table.actionEndsAt, now: Date.now() })
        ? { ok: false, error: 'The time bank opens when your clock is low' }
        : table.useTimeBank(ws.userId);
      if (!res.ok) ws.send(JSON.stringify({ type: 'error', error: res.error }));
      else broadcastState(entry.table);
      return;
    }
    if (msg.type === 'action') {
      const entry = LIVE_TABLES.get(msg.tableId);
      if (!entry) return;
      const table = entry.table;
      const stale = staleHandError(table, msg) || staleTurnError(table, msg);
      if (stale) return ws.send(JSON.stringify({ type: 'error', error: stale, stale: true, handNo: table.handNo }));
      // `quickfold` (Rush Fast Fold) is the one action valid before the player's turn.
      const isQuickFold = msg.action === 'quickfold';
      if(table.tournament?.mysteryBattle && TOURNAMENT_ROOMS.get(table.cfg.tournamentId)?.shootoutTable===table.cfg.id && !TOURNAMENT_ROOMS.get(table.cfg.tournamentId)?.finalTable)
        return;
      const res = isQuickFold ? table.quickFold(ws.userId) : table.act(ws.userId, msg.action, msg.amount);
      if (!res.ok) ws.send(JSON.stringify({ type: 'error', error: res.error }));
      else if(table.rush && table.tournament?.mysteryBattle && (isQuickFold||msg.action==='fold')){
        const room=TOURNAMENT_ROOMS.get(table.cfg.tournamentId);
        room?.battleRushMove(table.cfg.id,ws.userId);broadcastState(table);
      }
      else if (table.rush && !table.tournament && (isQuickFold || msg.action === 'fold')) {
        // Instant re-seat: leave the running hand now for a new table of the pool.
        if (RUSH_POOL.foldOut(table, ws.userId) === 'leave') leaveAfterHandNow(table, ws.userId, { forfeit: true });
        broadcastState(table);
      }
      return;
    }
    if (msg.type === 'rebuy' || msg.type === 'addon') {
      const entry = LIVE_TABLES.get(msg.tableId);
      if (!entry) return;
      const table = entry.table;
      const seat = table.seatOf(ws.userId);
      if (!seat) return ws.send(JSON.stringify({ type: 'error', error: 'not seated' }));
      if (table.tournament?.managed && !usesOrganizerChips(table)) {
        const kind = msg.type;
        const reject = error => ws.send(JSON.stringify({type:'error',error}));
        const t = db.prepare("SELECT * FROM tournaments WHERE id=? AND status='running'").get(table.cfg.tournamentId);
        const room = t && TOURNAMENT_ROOMS.get(t.id);
        if (usesGgReloadControls(t)) return reject('Use the tournament rebuy and add-on controls for this event');
        if (!room || room.deal || room.winner || room.isFinished(ws.userId) || (table.handInProgress() && seat.player.inHand))
          return reject('Tournament reload unavailable during a hand or after elimination');
        if (typeof msg.idempotencyKey !== 'string' || !/^[a-zA-Z0-9:_-]{1,128}$/.test(msg.idempotencyKey))
          return reject('Tournament reload requires an idempotency key');
        const offer = reloadOffer(t,kind,room.syncLevel(),seat.player.stack,reloadsUsed(t.id,ws.userId,kind),addonBreak(room.tournament));
        if (!offer) return reject('Tournament reload unavailable');
        const stack = seat.player.stack;
        let applied;
        try {
          applied = buyTournamentReload(ws.userId,t,kind,msg.idempotencyKey,offer,() => {
            seat.player.stack += offer.chips;
            if (kind === 'addon') seat.player.addonTaken = true;
            if (!ROOM_OWNER.save(room,{voidLiveHands:true}).ok) throw new Error('Could not save reload');
          });
        } catch (err) {
          seat.player.stack = stack;
          if (kind === 'addon') seat.player.addonTaken = false;
          return reject(err.message);
        }
        if (applied) {
          room.tournament.prizePool = tournamentPrizePool({...t,reload_pool:t.reload_pool + offer.price});
          if (kind === 'rebuy' && stack === 0) table.clearRebuyHold(ws.userId);
          broadcastState(table);
        }
        ws.send(JSON.stringify({type:'tourney_reload',kind,applied}));
        return;
      }
      if (msg.type === 'addon') return ws.send(JSON.stringify({type:'error',error:'No add-on here'}));
      if (table.tournament || table.spin) return ws.send(JSON.stringify({ type: 'error', error: 'Rebuys are not available here' }));
      // Optimistic check (F14 version): the pending amount and the seat's top-up version the client
      // saw. The version never resets, so a request replayed after its top-up settled is refused.
      const stale = topUpRequestError(seat.player, { basePending: msg.basePending, topUpVersion: msg.topUpVersion });
      if (stale) return ws.send(JSON.stringify({ type: 'error', error: stale }));
      // During a hand the seat was dealt into (or with chips already pending) it becomes the pending top-up.
      if (topUpWaitsForDeal(table, seat.player) || seat.player.pendingTopUp > 0) return queueTopUp(ws, table, seat.player, msg.amount, msg.idempotencyKey);
      if (toStrictInt(msg.amount) === 0) return;
      const amount = toStrictInt(msg.amount, { min: 1 });
      const u = db.prepare('SELECT * FROM users WHERE id = ? AND deleted_at IS NULL AND banned = 0').get(ws.userId);
      const walletBalance = u && (usesOrganizerChips(table) ? chipWalletBalance(table, u.id) : u.balance);
      if (!u || (amount !== null && walletBalance < amount)) return ws.send(JSON.stringify({ type: 'error', error: 'not enough balance' }));
      // F14 limits: up to the table maximum; at least the table minimum, or all the wallet holds.
      const limits = addChipsLimits({ stack: seat.player.stack, minBuyin: table.cfg.min_buyin, maxBuyin: table.cfg.max_buyin, balance: walletBalance });
      if (amount === null || amount < limits.min || amount > limits.max) {
        return ws.send(JSON.stringify({ type: 'error', error: 'Top-up must bring your stack within the table buy-in limits' }));
      }
      if (!seat.player.sessionId) seat.player.sessionId = `${table.cfg.id}:${randomUUID()}`;
      const sessionId = seat.player.sessionId;
      const rebuyNo = (seat.player.rebuyCount || 0) + 1;
      // A client key (one per Add Chips submission) makes a retried message a no-op replay.
      const award = usesOrganizerChips(table) ? seatLedger(table, seat.player)({ kind: 'rebuy', amount: -amount, reference: rebuyReference(sessionId, rebuyNo, msg.idempotencyKey) }) : addTransactionEx(u.id, 'rebuy', -amount, `Rebuy ${table.cfg.name}`, 'USD', {
        sessionId, reference: rebuyReference(sessionId, rebuyNo, msg.idempotencyKey), onDuplicate: 'skip',
      });
      if (!award.applied) return broadcastState(table);
      seat.player.rebuyCount = rebuyNo;
      seat.player.stack += amount;
      noteTopUpApplied(seat.player);
      // Reloading clears the bust prompt; the deal can resume sooner.
      table.clearRebuyHold(ws.userId);
      broadcastState(table);
      return;
    }
    if (msg.type === 'cancel_topup' || msg.type === 'remove_chips') {
      const entry = LIVE_TABLES.get(msg.tableId);
      if (!entry) return;
      const table = entry.table;
      const seat = table.seatOf(ws.userId);
      if (!seat) return ws.send(JSON.stringify({ type: 'error', error: 'not seated' }));
      if (table.tournament || table.spin || !seat.player.sessionId) return ws.send(JSON.stringify({ type: 'error', error: 'Chips cannot change here' }));
      const ledger = seatLedger(table, seat.player);
      const res = msg.type === 'cancel_topup'
        ? cancelPendingTopUp({ player: seat.player, ledger })
        : removeChips({ table, player: seat.player, amount: toStrictInt(msg.amount), key: typeof msg.key === 'string' ? msg.key : null, ledger });
      if (!res.ok) return ws.send(JSON.stringify({ type: 'error', error: res.error }));
      broadcastState(table);
      return;
    }
    if (msg.type === 'sit_out') {
      const entry = LIVE_TABLES.get(msg.tableId);
      if (!entry) return;
      const seat = entry.table.seatOf(ws.userId);
      if (!seat) return ws.send(JSON.stringify({ type: 'error', error: 'Take a seat first' }));
      if (!msg.value) seat.player.missedTurns = 0;
      const res = entry.table.requestSitOut(ws.userId, !!msg.value);
      if (!res.ok) return ws.send(JSON.stringify({ type: 'error', error: res.error }));
      broadcastState(entry.table);
      return;
    }
    if (msg.type === 'sit_out_all') {
      const tables = [...LIVE_TABLES.values()].map((e) => e.table);
      const res = sitOutEverywhere(tables, ws.userId, !!msg.value);
      if (!res.tables && !res.errors.length) return ws.send(JSON.stringify({ type: 'error', error: 'Take a seat first' }));
      if (res.errors.length) ws.send(JSON.stringify({ type: 'error', error: res.errors[0] }));
      for (const t of tables) if (t.seatOf(ws.userId)) broadcastState(t);
      return;
    }
    if (msg.type === 'shuffle') {
      const entry = LIVE_TABLES.get(msg.tableId);
      if (!entry) return;
      const seat = entry.table.seatOf(ws.userId);
      if (!seat) return ws.send(JSON.stringify({ type: 'error', error: 'Take a seat first' }));
      const now = Date.now();
      if (now - (entry.lastShuffleAt || 0) < 3000) return;
      entry.lastShuffleAt = now;
      entry.table.emit({ type: 'chip_shuffle', seat: seat.index, playerId: ws.userId, nick: seat.player.nick });
      return;
    }
    if (msg.type === 'straddle_decide') {
      const entry = LIVE_TABLES.get(msg.tableId);
      if (!entry) return;
      const res = entry.table.decideStraddle(ws.userId, String(msg.decision || ''));
      if (!res.ok) return ws.send(JSON.stringify({ type: 'error', error: res.error }));
      broadcastState(entry.table);
      return;
    }
    if (msg.type === 'show_cards') {
      const entry = LIVE_TABLES.get(msg.tableId);
      if (!entry) return;
      const res = entry.table.showCards(ws.userId, msg.cards);
      if (!res.ok) return ws.send(JSON.stringify({ type: 'error', error: res.error }));
      return;
    }
    if (msg.type === 'show_at_end') {
      const entry = LIVE_TABLES.get(msg.tableId);
      if (!entry) return;
      const res = entry.table.markShowAtEnd(ws.userId, msg.cards);
      if (!res.ok) return ws.send(JSON.stringify({ type: 'error', error: res.error }));
      return broadcastState(entry.table);
    }
    if (msg.type === 'rabbit') {
      const entry = LIVE_TABLES.get(msg.tableId);
      if (!entry) return;
      // Only players dealt into the hand may hunt, and only they see the cards.
      if (!entry.table.rabbitCardsFor(ws.userId)) return;
      for (const client of entry.clients) {
        const cards = client.readyState === 1 ? entry.table.rabbitCardsFor(client.userId) : null;
        if (cards) client.send(JSON.stringify({ type: 'event', event: { type: 'rabbit', cards, at: Date.now() } }));
      }
      return;
    }
    if (['flip_burn','deal_request','deal_vote'].includes(msg.type)) {
      const table = LIVE_TABLES.get(msg.tableId)?.table;
      if (!ws.userId || !table?.seatOf(ws.userId)) return;
      const room = TOURNAMENT_ROOMS.get(table.cfg.tournamentId);
      try {
        const result = msg.type === 'flip_burn' ? (msg.handNo === table.handNo && table.burnFlipCard(ws.userId,msg.index))
          : msg.type === 'deal_request' ? room?.requestDeal(ws.userId) : room?.voteDeal(ws.userId,msg.id,msg.accept);
        if (!result?.ok) return ws.send(JSON.stringify({type:'error',error:result?.error || 'Choice unavailable'}));
        broadcastState(table);
      } catch (err) {
        console.error('tournament decision',err);
        ws.send(JSON.stringify({type:'error',error:'Could not settle tournament decision'}));
      }
      return;
    }
    if (msg.type === 'run_decide') {
      const entry = LIVE_TABLES.get(msg.tableId);
      if (!entry) return;
      const res = entry.table.decideRuns(ws.userId, Number(msg.runs));
      if (!res.ok) return ws.send(JSON.stringify({ type: 'error', error: res.error }));
      broadcastState(entry.table);
      return;
    }
    if (msg.type === 'chat' || msg.type === 'reaction' || msg.type === 'emote') {
      return chatService.handleFrame(ws, msg);
    }
    if (msg.type === 'ping') ws.send(JSON.stringify({ type: 'pong', t: Date.now() }));
  }

  ws.on('close', () => {
    for (const id of ws.tables) {
      const entry = LIVE_TABLES.get(id);
      if (!entry) continue;
      entry.clients.delete(ws);
      const table = entry.table;
      const seat = table.seatOf(ws.userId);
      if (seat) {
        // Hold the seat: a dropped connection is not a decision to leave. sweepDisconnected()
        // cashes the player out if they have not come back within the grace period.
        if (!hasLiveSocket(entry, ws.userId)) {
          seat.player.disconnected = true;
          seat.player.disconnectedAt = Date.now();
        }
      } else if (!hasLiveSocket(entry, ws.userId)) {
        // Reloading a spectator tab drops its socket before the replacement arrives.
        if (waitlist.position(waitState, ws.userId, waitlist.tableQueue(id))) {
          (entry.waitingDisconnects ??= new Map()).set(ws.userId, Date.now());
        }
      }
      broadcastState(table);
    }
  });
});

setInterval(flushRushQueue, 900).unref();

// Scheduled tournaments move out of registration on their own start time and
// open their room, so every flight shares one blind clock from that moment.
// One registering event's share of a scheduler sweep. It throws when its work cannot be done; the
// sweep reports that and moves on to the next event.
function sweepScheduledEvent(t, now) {
  if(t.id.startsWith('play-rotation-') || t.ruleset==='play_holdem_pko' || (isFlipGo(t) && fundedCustomFlip(t.id))){
    if(!rotationEnabled || Date.parse(t.start_at)>now)return;
    rotation.fillDue(t,now);
    startTournament(db.prepare('SELECT * FROM tournaments WHERE id=?').get(t.id));return;
  }
  if (isShowcaseId(t.id)) return; // only the showcase keeper starts these, with bots
  if (isHouseEvent(t)) { applyHouseEvent(t); return; }
  if (t.private && t.play_money && t.entrants < 2 && Date.parse(t.start_at) <= now &&
      db.prepare('SELECT 1 FROM sunday_crown_events WHERE tournament_id=?').get(t.id)) {
    cancelUnderfilledTournament(t, now);
    return;
  }
  if (isStaleEmptyEvent(t, now)) {
    // A Cash Chip event may hold issued tickets: cancelEvent refunds them; a bare status
    // change would leave their chips in ticket:<id> with no way back.
    if (t.chip_economy) {
      try { cancelUnderfilledTournament(t, now); } catch (error) { console.error('stale Cash Chip event not cancelled', t.id, error); }
    } else {
      // Together or not at all: a refund that fails leaves the event for the next sweep.
      inAdminTransaction(() => {
        const closed = db.prepare("UPDATE tournaments SET enabled=0,status='cancelled' WHERE id=? AND status='registering' AND entrants=0").run(t.id);
        if (closed.changes) refundSetupFee(t);
      });
    }
    return;
  }
  const start = Date.parse(t.start_at);
  if (Number.isFinite(start) && start <= Date.now()) {
    const ready = t.phase_type === 'final' && t.phase_group
      ? loadResolvedPhaseQualifiers(db, t.phase_group, t.day1_carry_mode || 'best').length > 0
      : (Number(t.entrants) >= 2 || (isFlipGo(t) && Number(t.entrants) === 1));
    // With Cash Chips switched off nothing can start, so leave waiting events for when they are back on.
    if (chipEconomyEnabled && isOverdueChipEvent(t, now)) startOrRefundOverdueChipEvent(t, ready);
    else if (ready) startTournament(t);
  }
}
/** Try once more, so an event is not lost to a server that was down at its start. If it still cannot start, refund it. */
function startOrRefundOverdueChipEvent(t, ready) {
  const stillWaiting = () => db.prepare('SELECT status FROM tournaments WHERE id=?').get(t.id)?.status === 'registering';
  let reason = 'too_few_players';
  if (ready) {
    try {
      startTournament(t);
      reason = 'not_started';
    } catch (error) {
      // Only a refusal to start is a reason to refund. Report any other fault, or one after the start, as usual.
      if (!error?.status || !stillWaiting()) throw error;
      reason = error.code || 'refused';
    }
  }
  if (!stillWaiting()) return;
  cancelChipTournament(t, 'cancel_overdue_chip_tournament', { reason });
}
// With no rotation event running, the sweep fills and starts the coverage event after the loop. It
// runs in isolation like every event's step, so a coverage event that cannot fill leaves the upkeep
// after it running.
function startRotationCoverage(eventId, now) {
  const t=db.prepare('SELECT * FROM tournaments WHERE id=?').get(eventId);
  rotation.fillDue(t,now);
  startTournament(db.prepare('SELECT * FROM tournaments WHERE id=?').get(t.id));
}
const scheduledEvents = createSweepAttempts();
const BOT_REGS=`FROM tourney_regs r JOIN play_rotation_bots b ON b.user_id=r.user_id WHERE r.tournament_id=?`;
const REPLACEABLE_BOT_REGS=`${BOT_REGS} AND r.entry_id NOT LIKE 'satellite:%'`;
const houseBots=createHouseBots({
  seats: MAX_TOURNAMENT_PLAYERS,
  counts: (id) => {
    const bots = db.prepare(`SELECT COUNT(*) n ${BOT_REGS}`).get(id).n;
    return { bots, humans: realRegistrants(id) - bots };
  },
  syncEntrants: (id) => db.prepare(`UPDATE tournaments SET entrants=(SELECT COUNT(*) FROM tourney_regs WHERE tournament_id=tournaments.id)
    WHERE id=? AND status='registering' AND entrants<>(SELECT COUNT(*) FROM tourney_regs WHERE tournament_id=tournaments.id)`).run(id),
  botAt: (position) => rotation.botAt(position),
  isEntered: (id, userId) => !!db.prepare('SELECT 1 FROM tourney_regs WHERE tournament_id=? AND user_id=?').get(id, userId),
  enter: (userId, t) => registerTournamentEntry(userId, t, randomUUID(), true),
  // A seat won in a satellite is never taken back.
  lastBots: (id, n) => db.prepare(`SELECT r.user_id ${REPLACEABLE_BOT_REGS} ORDER BY r.rowid DESC LIMIT ?`).all(id, n).map((r) => r.user_id),
  withdraw: (userId, t) => refundTournamentEntry(userId, t),
});
/** New bot entries per scheduler sweep, so filling every event never holds up the tables. */
const HOUSE_BOT_ENTRIES_PER_SWEEP = 60;
const HOUSE_BOT_ENTRIES_PER_WRITE = 10;
const houseBotFills = createSweepAttempts();
function fillHouseEvents(rows, now) {
  let left = HOUSE_BOT_ENTRIES_PER_SWEEP;
  for (const t of rows) {
    if (!houseBotTarget(t)) continue;
    // A due event is completed at once: it starts in this sweep.
    const due = Date.parse(t.start_at) <= now;
    if (left > 0 || due) houseBotFills.attempt(t.id, () => {
      // A few entries per write: one failure undoes only its own group.
      for (let entered = -1; entered !== 0 && (left > 0 || due);) {
        const limit = due ? HOUSE_BOT_ENTRIES_PER_WRITE : Math.min(left, HOUSE_BOT_ENTRIES_PER_WRITE);
        entered = writeTogether(db, () => houseBots.reconcile(t, { limit }));
        left -= entered;
      }
    });
  }
  houseBotFills.forgetExcept(rows.map((t) => t.id));
}
/** Entries held by bots, per event. Seat-taking removes registrations, not these award entries. */
function botEntrants() {
  return new Map(db.prepare(`SELECT a.tournament_id id, COUNT(*) n FROM tourney_award_entries a
    JOIN play_rotation_bots b ON b.user_id=a.user_id WHERE a.entry_id IS NOT NULL GROUP BY a.tournament_id`).all().map((r) => [r.id, r.n]));
}
/** The event with how many of its advertised entrants are bots. */
function entryTicket(t, lookup) {
  const ticket = !t.chip_economy && !carriesBounty(t) && lookup(t);
  return ticket ? { id: ticket.id, kind: ticket.kind } : null;
}

function withBotCount(t, bots) {
  const people = isShowcaseId(t.id)
    ? db.prepare('SELECT COUNT(*) n FROM tourney_award_entries WHERE tournament_id=? AND entry_id IS NOT NULL').get(t.id).n : 0;
  const n = isShowcaseId(t.id) ? Number(t.entrants) - people : bots.get(t.id) || 0;
  const protection = t.bubble_protection && t.payout_curve === 'gg' && !t.chip_economy
    ? { bubbleProtectedPlaces: ggBubbleProtectedPlaces(t.entrants) } : {};
  return { ...t, ...protection, bots: Math.max(0, Math.min(Number(t.entrants) || 0, n)) };
}
setInterval(() => {
  try {
    if (shuttingDown || startupMaintenance() || !startupTournamentRoomsRestored) return;
    const now=Date.now(),slot=Math.floor(now/1800000);
    if (now >= nextCrownCheck) {
      nextCrownCheck = now + 60000;
      try { publishSundayCrowns(db, now); }
      catch (error) { console.error('Sunday Crown publication deferred', error.message); }
    }
    if(rotationEnabled && slot!==rotationPublishedAt){
      try { rotation.publish(now); rotationPublishedAt=slot; }
      catch(error){ console.warn(`Play rotation publish deferred: ${error.message}`); rotationPublishedAt=slot; }
    }
    if (showcaseEnabled()) keepShowcaseTournaments();
    else closeShowcaseTournaments();
    const registering = db.prepare("SELECT * FROM tournaments WHERE status = 'registering' AND enabled = 1");
    if (rotationEnabled) fillHouseEvents(registering.all(), now);
    const rows = registering.all();
    for (const t of rows) scheduledEvents.attempt(t.id, () => sweepScheduledEvent(t, now));
    scheduledEvents.forgetExcept(rows.map((t) => t.id));
    if(rotationEnabled){
      const coverage=rotation.ensureCoverage(now,t=>{
        const room=TOURNAMENT_ROOMS.get(t.id);
        const roomAlive=!!(room&&!room.winner&&room.alivePlayers().length);
        const sessionStates=!roomAlive&&isFlipGo(t)?db.prepare(`
          SELECT s.state FROM flip_sessions s
          WHERE s.id IN (
            SELECT session FROM flip_event_flights WHERE event=?
            UNION ALL
            SELECT session FROM flip_event_tables WHERE event=?
          )`).all(t.id,t.id).map(({state})=>state):[];
        return rotationGameplayActive({ruleset:t.ruleset,roomAlive,sessionStates});
      });
      if(coverage.created||coverage.reason==='pending') scheduledEvents.attempt(coverage.id, () => startRotationCoverage(coverage.id, now));
    }
    for(const t of db.prepare("SELECT * FROM tournaments WHERE status='running' AND ruleset='play_flip_go' AND chip_economy=0").all()){
      flipEvents.tick(t,(event,field,{skippedFlip})=>{
        // The paid Go field is the unique players after combining every
        // qualifying stack; payout calculation must use that count.
        event.goQualifiers = field.length;
        const room=ensureTournamentRoom(event);
        const level=flipGoOpeningLevel(field.reduce((n,p)=>n+p.stack,0)/field.length);
        Object.assign(room.tournament,{flipGoLevels:true,blindEvery:5,level,levelStartedAt:Date.now()});
        Object.assign(room.tournament,{goQualifiers:field.length,flipGoFinal:!skippedFlip,prizePool:tournamentPrizePool(event)});
        if(!room.tournament.goAwards){
          const exact=skippedFlip?null:goPrizeTables.select(event.id,tournamentPrizePool(event),field.length);
          room.tournament.goAwards=(skippedFlip?skippedFlipPrizes(tournamentPrizePool(event)):(exact?.payouts ?? room.payouts())).map(p=>p.amount);
          if(exact)room.tournament.goPrizeTableRevision=exact.revision;
        }
        if(field.length<=room.finalTableSeats)room.finalTable=true;
        const regs=field.map(p=>({...db.prepare('SELECT id,nick,avatar,country FROM users WHERE id=?').get(p.userId),goStack:p.stack,scheduleBot:rotation.isBot(p.userId)}));
        const seated=room.seatRegistrants(regs,{stack:event.starting_stack});
        if(seated.failed.length)throw Error('Could not seat Go field');
        if(field.length===1)room.checkWinner();
        // Go bots can deal immediately on seating. Persist their opening
        // stacks, not a transient hand, so a crash before showdown cannot
        // lose the qualified stacks.
        saveTournamentRoom(room,{voidLiveHands:true});
      });
    }
    repairStuckHouseEvents();
    alignHouseFinals();
    for (const seat of retrySatelliteSeats()) console.log('satellite seat retried', seat.sourceTournamentId, seat.userId, seat.status);
    // A finished event whose tables are all gone no longer needs its room.
    for (const [id, room] of TOURNAMENT_ROOMS) {
      if (room.winner && !room.flights.length) TOURNAMENT_ROOMS.delete(id);
    }
  } catch (err) { console.error('tournament scheduler', err); }
}, TOURNAMENT_SCHEDULER_MS).unref();

// Multi-table tournaments rebalance and break short tables between hands.
setInterval(() => {
  try { if (!startupMaintenance()) ROOM_OWNER.sweepAll(); } catch (err) { console.error('tournament sweep', err); }
}, 2000).unref();

// Stacks change every hand; this also captures a blind level that changed between hands.
setInterval(() => {
  try { if (!startupMaintenance()) ROOM_OWNER.scheduleAll(); } catch (err) { console.error('tournament snapshot schedule', err); }
}, 15000).unref();

const GUEST_NICK_ATTEMPTS = 20;

/** A free "Guest1234" nickname, or null when every attempt collided. */
function freeGuestNick() {
  for (let i = 0; i < GUEST_NICK_ATTEMPTS; i++) {
    const nick = `Guest${randomInt(1000, 1000000)}`;
    if (!identityTaken(nick)) return nick;
  }
  return null;
}

/**
 * Create an account with the opening play balance. The row starts at zero and the
 * ledger entry carries the whole opening balance, so balance and ledger agree; the
 * welcome claim is recorded so the Cashier cannot pay it again.
 */
function identityTaken(name, exceptUserId = 0) {
  return !!db.prepare('SELECT 1 FROM users WHERE (lower(login) = lower(?) OR lower(nick) = lower(?)) AND id != ?').get(name, name, exceptUserId);
}

function parseBet(value) {
  return Math.max(MIN_BET, Math.min(MAX_BET, toInt(value) ?? 100));
}

function removeFromLiveTables(userId, reason) {
  for (const entry of LIVE_TABLES.values()) {
    if (entry.table.seatOf(userId)) cashOutSeat(entry.table, userId, reason);
  }
  for (const client of wss.clients) if (client.userId === userId) client.close(4003, reason);
}

// A normal quit must settle every seat at its real stack; only a hard crash falls back to
// the buy-in refund performed by refundOpenSessions() on the next start.
let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  stopHeartbeat();
  // Date the saved wait list: an offer already past its deadline now comes back expired after the restart.
  try { saveWaitlist(db, waitState); } catch (e) { console.error('shutdown waitlist save', e); }
  // Snapshot tournament rooms before the live tables are closed underneath them. A hand
  // still running is voided in the snapshot, so every seated player returns after the restart.
  // Settle what the last finished hands decided first (a deploy must not lose a knockout's bounty).
  for (const room of TOURNAMENT_ROOMS.values()) {
    try { if (!room.winner) settleFinishedHands(room); } catch (e) { console.error('shutdown settle', room.id, e); }
  }
  try { ROOM_OWNER.flushAll({ voidLiveHands: true, shutdown: true }); } catch { /* best effort */ }
  try {
    for (const [id, entry] of [...LIVE_TABLES.entries()]) {
      // A multi-table tournament seat is not cashed out: the room snapshot restores it,
      // and cashing out would forfeit the entry the restored player still needs.
      if (entry.table.cfg.tournamentId && TOURNAMENT_ROOMS.has(entry.table.cfg.tournamentId)) {
        clearInterval(entry.timer);
        LIVE_TABLES.delete(id);
        continue;
      }
      closeLiveTable(id, 'Client closed');
    }
  } catch (e) {
    console.error('shutdown cash-out failed', e);
  }
  console.log(`SHUTDOWN ${signal}`);
  for (const client of wss.clients) client.terminate();
  operatorListener?.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

function restoreRunningTournamentRooms() {
  try {
    const rows = db.prepare("SELECT * FROM tournaments WHERE status = 'running' AND enabled = 1").all();
    const safeRows = rows.filter((t) => {
      if (!t.chip_economy || (chipEconomyEnabled && canRestoreChipEvent(db, t.id, loadRoomSnapshot(db, t.id)))) return true;
      db.prepare("UPDATE tournaments SET status='paused' WHERE id=?").run(t.id);
      db.prepare('INSERT INTO audit_log(actor,action,detail) VALUES (?,?,?)').run('system', 'organizer_event_recovery_required', t.id);
      return false;
    });
    // A Quick Flip still in its Flip Stage has no room yet. An empty one would hide its players,
    // tables and closing time from the lobby until the final starts.
    const flipping = db.prepare("SELECT 1 FROM flip_event_state WHERE event=? AND stage NOT IN ('go','go_skipped')");
    const restored = ROOM_OWNER.restoreRunning(safeRows.filter((t) => !isFlipGo(t) || !flipping.get(t.id)));
    startupTournamentRoomsRestored = true;
    if (rotationEnabled) {
      for (const row of db.prepare('SELECT * FROM tables WHERE enabled=1 AND private=0').all()) {
        if (publicCash(row)) getLiveTable(row.id);
      }
    }
    alignHouseFinals();
    if (restored) console.log(`tournament rooms restored: ${restored}`);
  } catch (err) { console.error('tournament boot restore', err); }
}

// The deck lives in memory; only identified unfinished hands can be refunded.
for (const stake of db.prepare(`SELECT s.user_id,s.session_id,s.amount FROM transactions s
  WHERE s.kind='blackjack' AND s.currency='USD' AND s.amount<0 AND s.reference='bj:stake:' || s.session_id
    AND NOT EXISTS (SELECT 1 FROM transactions e WHERE e.user_id=s.user_id AND e.reference='bj:end:' || s.session_id)`).all()) {
  addTransactionEx(stake.user_id, 'blackjack', -stake.amount, 'Interrupted Blackjack hand refunded', 'USD', {
    sessionId: stake.session_id, reference: 'bj:end:' + stake.session_id, onDuplicate: 'skip',
  });
}
// The in-memory Crash game cannot resume. Void only a provably outstanding stake.
for (const stake of db.prepare(`SELECT s.user_id,s.session_id,s.amount FROM transactions s
  WHERE s.kind='crash_bet' AND s.currency='USD' AND s.amount<0 AND s.reference='crash:stake:' || s.session_id
    AND NOT EXISTS (SELECT 1 FROM transactions e WHERE e.user_id=s.user_id AND e.reference='crash:end:' || s.session_id)`).all()) {
  addTransactionEx(stake.user_id, 'crash_refund', -stake.amount, 'Interrupted Crash round refunded', 'USD', {
    sessionId: stake.session_id, reference: 'crash:end:' + stake.session_id, onDuplicate: 'skip',
  });
}
const refunded = refundOpenSessions();
if (refunded) console.log(`refunded ${refunded} open table session(s)`);
function waitForStartupRelease() {
  if (!startupMaintenance()) return restoreRunningTournamentRooms();
  setTimeout(waitForStartupRelease, 250).unref();
}
if (STARTUP_GRACE_MS > 0 || startupHoldConfigured(STARTUP_HOLD_FILE)) waitForStartupRelease();
else restoreRunningTournamentRooms();
if (operatorTlsDir) {
  operatorListener = createOperatorListener({ dir: operatorTlsDir, adminOrigin: process.env.GGPOKER_ADMIN_ORIGIN, server,
    refuse: (res) => json(res, 403, { error: 'Operator identity or origin refused' }) });
  operatorListener.listen(Number(process.env.GGPOKER_ADMIN_TLS_PORT || 5197), process.env.GGPOKER_BIND || '127.0.0.1');
}
// After a network drop every player connects again in the same second. Node queues only 511 new
// connections; the rest are turned away and browsers wait up to 15 seconds to try again. The system
// may lower this (net.core.somaxconn, 4096 on current Linux).
const CONNECTION_QUEUE = 4096;
server.listen(PORT, process.env.GGPOKER_BIND || '127.0.0.1', CONNECTION_QUEUE, () => {
  const port = server.address().port;
  console.log(`LISTENING ${port}`);
  console.log(`OpenPoker server: http://127.0.0.1:${port}`);
  if (process.env.NODE_ENV === 'production' && !operatorTlsDir) {
    console.warn('Operator TLS is not configured; admin API disabled.');
  }
});
