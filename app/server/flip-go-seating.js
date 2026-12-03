// The field is produced by the paid Flip sessions, never by a client request.
export function seatQualifiedGoField(db, room, field) {
  if (!Array.isArray(field) || !field.length || new Set(field.map(p => p.userId)).size !== field.length)
    throw Error('Expected one combined Go stack per qualifier');
  const user = db.prepare('SELECT id,nick,avatar,country FROM users WHERE id=?');
  const registrants = field.map(({userId,stack}) => {
    const identity = user.get(userId);
    if (!identity || !Number.isSafeInteger(stack) || stack <= 0) throw Error('Invalid Go qualifier');
    return {...identity,goStack:stack};
  });
  const result = room.seatRegistrants(registrants);
  if (result.failed.length) throw Error('Could not seat Go field');
  return result;
}
