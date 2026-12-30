export const TOURNAMENT_WINS_METRIC='Unique non-satellite tournament wins';

export function createPublicProfileStats(db){
  const ranked=db.prepare(`SELECT u.id,u.nick,COUNT(DISTINCT CASE
      WHEN x.kind='tourney_win' AND t.id IS NOT NULL AND t.status='completed' AND UPPER(COALESCE(t.mode,'STANDARD'))<>'SATELLITE'
      THEN x.tournament_id END) AS trophyCount
    FROM users u LEFT JOIN transactions x ON x.user_id=u.id
    LEFT JOIN tournaments t ON t.id=x.tournament_id
    WHERE u.banned=0 AND u.deleted_at IS NULL
    GROUP BY u.id,u.nick
    ORDER BY trophyCount DESC,u.nick ASC,u.id ASC`);
  return {read(userId){
    const rows=ranked.all(),index=rows.findIndex(row=>Number(row.id)===Number(userId));
    if(index<0)return null;
    // Without a win there is no rank: ordering the winless by nickname would make the first one #1.
    const trophyCount=Number(rows[index].trophyCount);
    return {trophyCount,tournamentWinsRank:trophyCount>0?index+1:null,tournamentWinsMetric:TOURNAMENT_WINS_METRIC};
  }};
}
