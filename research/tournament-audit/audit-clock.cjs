// Test processes only. Keep short payout replays away from the real :55 break.
// Children inherit the same offset, so HTTP deadlines and fixture dates agree.
const OriginalDate=Date;
const supplied=process.env.DANGG_AUDIT_CLOCK_SHIFT_MS;
const realNow=OriginalDate.now();
const shift=supplied ? Number(supplied) : Math.floor(realNow/3600000)*3600000+5*60000-realNow;
if(!Number.isSafeInteger(shift))throw Error('Invalid isolated audit clock offset');
process.env.DANGG_AUDIT_CLOCK_SHIFT_MS=String(shift);
global.Date=class extends OriginalDate {
 constructor(...args){super(...(args.length?args:[OriginalDate.now()+shift]));}
 static now(){return OriginalDate.now()+shift;}
};
