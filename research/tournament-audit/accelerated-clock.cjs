// Isolated child only: accelerate the tournament clock and engine tick intervals.
const original=Date, start=original.now(), speed=40;
const clock=()=>start+(original.now()-start)*speed;
global.Date=class extends original {constructor(...args){super(...(args.length?args:[clock()]));}static now(){return clock();}};
const interval=global.setInterval;
global.setInterval=(fn,ms,...args)=>interval(fn,Math.max(10,ms/speed),...args);
