// A form that sends what was typed: once sent, clear a field only if it still holds exactly that text.

/** For a state setter: clears the field if it still holds `sent`, keeps anything typed since, even a space. */
export const clearIfUnchanged = (sent: string) => (current: string): string => (current === sent ? '' : current);
