// The field is produced by the paid Flip sessions, never by a client request.
import {flipGoPrizes,skippedFlipPrizes} from './flip-go-prizes.js';
export function seatQualifiedGoField(db, room, field, {skippedFlip=false,exact=null,isScheduledBot=()=>false}={}) {
  if (!Array.isArray(field) || !field.length || new Set(field.map(p => p.userId)).size !== field.length)
    throw Error('Expected one combined Go stack per qualifier');
  const user = db.prepare('SELECT id,nick,avatar,country FROM users WHERE id=?');
  const registrants = field.map(({userId,stack}) => {
    const identity = user.get(userId);
    if (!identity || !Number.isSafeInteger(stack) || stack <= 0) throw Error('Invalid Go qualifier');
    const scheduledBot=!!isScheduledBot(userId);
    return {...identity,goStack:stack,isBot:scheduledBot,scheduleBot:scheduledBot};
  });
  room.tournament.goAwards ??= (skippedFlip ? skippedFlipPrizes(room.tournament.prizePool)
    : exact?.payouts ?? flipGoPrizes(room.tournament.prizePool,field.length)).map(row=>row.amount);
  room.tournament.goFieldSize=field.length;
  if(field.length<=9){room.goFinalTable=true;room.seats=9;}
  const result = room.seatRegistrants(registrants);
  if (result.failed.length) throw Error('Could not seat Go field');
  if (field.length === 1) {
    // All Flip tables have settled. No opponent remains to deal a Go hand.
    room.goPlaces = 1;
    room.checkWinner();
  }
  return result;
}
