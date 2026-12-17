export const pockets = [0,32,15,19,4,21,2,25,17,34,6,27,13,36,11,30,8,23,10,5,24,16,33,1,20,14,31,9,22,18,29,7,28,12,35,3,26];
export const step = 360 / pockets.length;

export function nextAngle(previous: number, number: number) {
  const index = pockets.indexOf(number);
  if (index < 0) throw new Error('Invalid wheel result');
  const remaining = (-index * step - previous) % 360;
  return previous + 1440 + (remaining + 360) % 360;
}
