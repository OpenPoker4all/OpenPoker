import test from 'node:test';
import assert from 'node:assert/strict';
import {flipPosting,flipPostingLevel,nextFlipButton} from './flip-posts.js';

const players = (seats, stack=10_000) => seats.map((seat) => ({userId:seat+1,seat,stack}));

test('Flip posting reproduces the observed eight-seat native opening pot', () => {
  assert.deepEqual(flipPosting(players([0,1,2,3,4,5,6,7]),{button:6,level:1}),{
    button:6,level:1,sb:100,bb:200,ante:25,smallBlindSeat:7,bigBlindSeat:0,postedPot:500,
    players:[
      {userId:1,seat:0,ante:25,blind:200,posted:225,behind:9775},
      {userId:2,seat:1,ante:25,blind:0,posted:25,behind:9975},
      {userId:3,seat:2,ante:25,blind:0,posted:25,behind:9975},
      {userId:4,seat:3,ante:25,blind:0,posted:25,behind:9975},
      {userId:5,seat:4,ante:25,blind:0,posted:25,behind:9975},
      {userId:6,seat:5,ante:25,blind:0,posted:25,behind:9975},
      {userId:7,seat:6,ante:25,blind:0,posted:25,behind:9975},
      {userId:8,seat:7,ante:25,blind:100,posted:125,behind:9875},
    ],
  });
});

test('heads-up dealer posts the small blind at native levels one and three', () => {
  const field=players([0,5]);
  const opening=flipPosting(field,{button:0,level:1});
  assert.deepEqual([opening.smallBlindSeat,opening.bigBlindSeat,opening.postedPot],[0,5,350]);
  const later=flipPosting(field,{button:0,level:3});
  assert.deepEqual([later.sb,later.bb,later.ante,later.postedPot],[150,300,40,530]);
});

test('posting takes the ante before a capped blind and reports chips behind', () => {
  const posting=flipPosting([{userId:1,seat:0,stack:30},{userId:2,seat:5,stack:500}],{button:0,level:1});
  assert.deepEqual(posting.players,[
    {userId:1,seat:0,ante:25,blind:5,posted:30,behind:0},
    {userId:2,seat:5,ante:25,blind:200,posted:225,behind:275},
  ]);
  assert.equal(posting.postedPot,255);
});

test('posting levels advance every five minutes and buttons move clockwise among survivors', () => {
  assert.equal(flipPostingLevel(1000,300_999),1);
  assert.equal(flipPostingLevel(1000,301_000),2);
  assert.equal(flipPostingLevel(1000,601_000),3);
  assert.equal(nextFlipButton([0,5],6),0);
});

test('native Stage C level two two-seat opening posts per-player ante and 420-chip forced pot', () => {
  // Synthetic seats 0/1 are only a coordinate mapping for the two visible
  // native seats; the native absolute seat numbers are not asserted. Source:
  // PLAYGG Stage C table 2, 2026-12-02 11:30:39, screenshot SHA-256
  // 81d053da515977827663f675900b19c6b8f3a8bf9f4ea1f528100274fbe4d570.
  const posting=flipPosting([
    {userId:'native-seat-a',seat:0,stack:16_000},
    {userId:'native-seat-b',seat:1,stack:10_000},
  ],{button:0,level:2});
  assert.deepEqual({sb:posting.sb,bb:posting.bb,ante:posting.ante,postedPot:posting.postedPot,smallBlindSeat:posting.smallBlindSeat,bigBlindSeat:posting.bigBlindSeat},
    {sb:120,bb:240,ante:30,postedPot:420,smallBlindSeat:0,bigBlindSeat:1});
  assert.deepEqual(posting.players,[
    {userId:'native-seat-a',seat:0,ante:30,blind:120,posted:150,behind:15_850},
    {userId:'native-seat-b',seat:1,ante:30,blind:240,posted:270,behind:9_730},
  ]);
  assert.equal(posting.players.reduce((sum,p)=>sum+p.behind,0)+posting.postedPot,26_000,'actual posted and behind outputs conserve opening stacks');
  assert.equal(flipPostingLevel(0,299_999),1);
  assert.equal(flipPostingLevel(0,300_000),2);
  assert.equal(flipPostingLevel(0,599_999),2);
  assert.equal(flipPostingLevel(0,600_000),3);
});
