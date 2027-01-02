// The fixed pointer is at twelve o'clock. Slices run clockwise from there.
export const sliceCenter = (index: number, count: number) => (index + 0.5) * 360 / count;
export const wheelStop = (index: number, count: number) => 360 - sliceCenter(index, count);
