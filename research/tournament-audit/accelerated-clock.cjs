// Isolated child only: accelerate the tournament clock and engine tick intervals.
// The test that starts the child passes the starting moment, so it can work out the child's time itself.
const original=Date, start=Number(process.env.ACCELERATED_CLOCK_START)||original.now(), speed=40;
const clock=()=>start+(original.now()-start)*speed;
global.Date=class extends original {constructor(...args){super(...(args.length?args:[clock()]));}static now(){return clock();}};
const interval=global.setInterval;
global.setInterval=(fn,ms,...args)=>interval(fn,Math.max(10,ms/speed),...args);
