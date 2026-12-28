#!/usr/bin/env python3
"""Independently verify persisted regular Hold'em hand settlements."""

import argparse
import collections
import copy
import itertools
import json
import sqlite3
from pathlib import Path

VALUES = "23456789TJQKA"
HAND_NAMES = ("High Card", "One Pair", "Two Pair", "Three of a Kind", "Straight",
              "Flush", "Full House", "Four of a Kind", "Straight Flush")


def card(raw):
    if not isinstance(raw, str) or len(raw) != 2 or raw[0] not in VALUES or raw[1] not in "cdhs":
        raise AssertionError(f"invalid card: {raw!r}")
    return {"v": VALUES.index(raw[0]) + 2, "s": raw[1]}


def five(cards):
    values = sorted((c["v"] for c in cards), reverse=True)
    groups = sorted(((n, rank) for rank, n in collections.Counter(values).items()), reverse=True)
    flush = len({c["s"] for c in cards}) == 1
    unique = sorted(set(values))
    straight = 5 if unique == [2, 3, 4, 5, 14] else max(unique) if len(unique) == 5 and unique[-1] - unique[0] == 4 else 0
    if flush and straight: return (8, straight)
    if groups[0][0] == 4: return (7, groups[0][1], groups[1][1])
    if [g[0] for g in groups] == [3, 2]: return (6, groups[0][1], groups[1][1])
    if flush: return (5, *values)
    if straight: return (4, straight)
    if groups[0][0] == 3: return (3, groups[0][1], *sorted((r for n, r in groups[1:]), reverse=True))
    pairs = sorted((r for n, r in groups if n == 2), reverse=True)
    if len(pairs) == 2: return (2, *pairs, next(r for n, r in groups if n == 1))
    if pairs: return (1, *pairs, *sorted((r for n, r in groups if n == 1), reverse=True))
    return (0, *values)


def hand_name(rank):
    return "Royal Flush" if rank == (8, 14) else HAND_NAMES[rank[0]]


def best(cards):
    return max(five(combo) for combo in itertools.combinations(cards, 5))


def verify_qualification(players, recorded, seats, button):
    target = recorded["target"]
    field = sorted((dict(p) for p in players), key=lambda p: (p["seat"] - button - 1) % seats)
    awards, transfers, unassigned = [], [], 0
    while True:
        reached = [p for p in field if p["inHand"] and p["stack"] >= target]
        if not reached: break
        excess = 0
        for p in reached:
            awards.append(p["id"]); excess += p["stack"] - target; p["stack"] = 0
        live = [p for p in field if p["inHand"] and p["stack"] > 0]
        if not live: unassigned += excess; break
        share, odd = divmod(excess, len(live))
        for index, p in enumerate(live):
            gain = share + (index < odd)
            if gain: p["stack"] += gain; transfers.append({"id": p["id"], "amount": gain})
    assert recorded == {"target": target, "awards": awards, "transfers": transfers,
                        "unassigned": unassigned, "removed": len(awards) * target}, "qualification mismatch"


def verify_posts(players, posts, blinds, button, seats, ante):
    """The recorded blinds: the right two players, the full amount unless it was all they had."""
    order = sorted(players, key=lambda p: (p["seat"] - button - 1) % seats)
    small, big = (order[-1], order[0]) if len(order) == 2 else order[:2]
    due = {small["id"]: ("sb", small), big["id"]: ("bb", big)}
    assert len({post["id"] for post in posts}) == len(posts) and {post["id"] for post in posts} == set(due), "posts name the wrong players"
    for post in posts:
        blind, player = due[post["id"]]
        amount = post["amount"]
        assert isinstance(amount, int) and not isinstance(amount, bool) and 0 < amount <= blinds[blind], "post is not a blind"
        if amount < blinds[blind]:
            paid_ante = ante.get("amount", 0) if ante.get("id") == player["id"] else 0
            assert paid_ante == 0 and player["totalBet"] <= amount, "a short blind must be all-in"


def verify_hand(hand):
    checks = collections.Counter()
    assert hand["game"] == "holdem", "only regular Hold'em is supported"
    saved_players = json.loads(hand["players"])
    players = [p for p in saved_players if p.get("inHand")]
    result, meta = json.loads(hand["result"]), json.loads(hand["meta"])
    assert set(meta) <= {"button", "tableSeats", "blinds", "anteMode", "bbAnte", "posts", "qualification"}, "unsupported hand metadata"
    assert set(meta["blinds"]) == {"sb", "bb", "ante"} and result.get("rake", 0) == 0
    if meta["blinds"]["ante"]:
        assert meta.get("anteMode") == "big-blind" and set(meta.get("bbAnte", {})) == {"id", "amount"}, "unknown ante metadata"
    assert len({p["seat"] for p in players}) == len(players) and meta["tableSeats"] > max(p["seat"] for p in players)
    integer = lambda value: isinstance(value, int) and not isinstance(value, bool) and value >= 0
    assert integer(hand["pot"]) and all(integer(p.get(key)) for p in saved_players for key in ("stack", "totalBet", "win")), "invalid chip field"
    assert all(not p.get("cards") or len(p["cards"]) == 2 for p in saved_players), "recorded hole cards must be pairs"
    assert all(len(p.get("cards", [])) == 2 for p in players), "every dealt player needs two hole cards"
    raw_cards = list(result.get("board", [])) + [raw for p in players for raw in p["cards"]]
    assert all(card(raw) for raw in raw_cards) and len(raw_cards) == len(set(raw_cards)), "cards must form one unique deck"
    assert hand["board"] == " ".join(result["board"]), "saved board disagrees with settlement"
    assert result["pot"] == hand["pot"] == sum(p["totalBet"] for p in players)
    if "posts" in meta:
        verify_posts(players, meta["posts"], meta["blinds"], meta["button"], meta["tableSeats"], meta.get("bbAnte") or {})
        checks["blindPosts"] += len(meta["posts"])
    actual = collections.Counter()
    for winner in result["winners"]:
        assert integer(winner["amount"])
        actual[winner["id"]] += winner["amount"]
    saved_wins = collections.Counter({p["id"]: p["win"] for p in saved_players})
    assert saved_wins == actual, f"saved player wins disagree with result: {saved_wins} != {actual}"
    if result.get("reason") == "fold":
        checks["folds"] += 1
        alive = [p for p in players if not p["folded"]]
        assert len(alive) == 1 and sum(w["amount"] for w in result["winners"]) == hand["pot"]
        assert {w["id"] for w in result["winners"]} == {alive[0]["id"]}
    else:
        checks["showdowns"] += 1
        assert result.get("reason") == "showdown" and len(result.get("board", [])) == 5, "unsupported settlement"
        board = [card(c) for c in result["board"]]
        ranks = {p["id"]: best([card(c) for c in p["cards"]] + board) for p in players if not p["folded"]}
        labels = {p["seat"]: hand_name(ranks[p["id"]]) for p in players if p["id"] in ranks}
        saved_labels = {row["seat"]: row["hand"] for row in result.get("hands", [])}
        assert saved_labels == labels, "saved rank labels are missing or incorrect"
        dead = (meta.get("bbAnte") or {}).get("amount", 0)
        dead_id = (meta.get("bbAnte") or {}).get("id")
        wagers = {p["id"]: p["totalBet"] - (dead if p["id"] == dead_id else 0) for p in players}
        # Match production buildPots: adjacent contribution bands with the
        # same eligible IDs are one pot, so an odd chip is allocated once
        # after coalescing (not once per source contribution level).
        bands, prior, seats = [], 0, meta["tableSeats"]
        for cap in sorted({amount for amount in wagers.values() if amount > 0}):
            checks["sidePotBands"] += 1
            contributors = [p for p in players if wagers[p["id"]] >= cap]
            amount = (cap - prior) * len(contributors) + (dead if prior == 0 else 0); prior = cap
            eligible = [p for p in contributors if not p["folded"]]
            assert eligible, "unsupported empty-eligibility contribution layer"
            if bands and [p["id"] for p in bands[-1]["eligible"]] == [p["id"] for p in eligible]:
                bands[-1]["amount"] += amount
            else:
                bands.append({"amount": amount, "eligible": eligible})
        expected = collections.Counter()
        for band in bands:
            amount, eligible = band["amount"], band["eligible"]
            high = max(ranks[p["id"]] for p in eligible)
            winners = [p for p in eligible if ranks[p["id"]] == high]
            winners.sort(key=lambda p: (p["seat"] - meta["button"] - 1) % seats)
            share, odd = divmod(amount, len(winners))
            checks["oddChipAwards"] += odd
            for index, winner in enumerate(winners): expected[winner["id"]] += share + (index < odd)
        assert expected == actual, f"winner/side-pot mismatch: expected {expected}, got {actual}"
        checks["bigBlindAntes"] += bool(dead)
    if "qualification" in meta:
        assert set(meta["qualification"]) == {"target", "awards", "transfers", "unassigned", "removed"}
        verify_qualification(players, meta["qualification"], meta["tableSeats"], meta["button"])
        checks["qualifications"] += len(meta["qualification"]["awards"])
    return checks


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("db", type=Path); parser.add_argument("event")
    parser.add_argument("--mutation-check", action="store_true")
    args = parser.parse_args()
    connection = sqlite3.connect(args.db.resolve().as_uri() + "?mode=ro", uri=True)
    connection.row_factory = sqlite3.Row
    tournament = connection.execute("SELECT game,mode,ruleset,ticket FROM tournaments WHERE id=?", (args.event,)).fetchone()
    assert tournament and tournament["game"] == "holdem"
    assert tournament["mode"] != "SATELLITE" or tournament["ruleset"] == "play_target_satellite", "unsupported satellite format"
    hands = [dict(row) for row in connection.execute("SELECT * FROM hands WHERE tournament_id=? ORDER BY id", (args.event,))]
    assert hands, "event has no saved hands"
    checks = collections.Counter()
    target = None
    if tournament["mode"] == "SATELLITE":
        assert str(tournament["ticket"]).startswith("target_stack:"), "qualifying target unavailable"
        target = int(tournament["ticket"].split(":")[1])
        assert target > 0
    for hand in hands:
        qualification = json.loads(hand["meta"]).get("qualification")
        if qualification is not None: assert qualification["target"] == target, "qualification target differs from event rules"
        checks.update(verify_hand(hand))
    mutation_rejected = player_mutation_rejected = consistent_mutation_rejected = None
    if args.mutation_check:
        candidates = []
        for hand in hands:
            winners = {winner["id"] for winner in json.loads(hand["result"])["winners"]}
            losers = [player for player in json.loads(hand["players"]) if player.get("inHand") and player["id"] not in winners]
            if losers: candidates.append((hand, losers))
        assert candidates, "no losing player available for recipient mutation"
        sample, losers = next((pair for pair in candidates if json.loads(pair[0]["result"]).get("reason") == "showdown" and any(not player["folded"] for player in pair[1])), candidates[0])
        mutated, result = copy.deepcopy(sample), json.loads(sample["result"])
        assert losers, "no deterministic losing player for mutation check"
        for winner in result["winners"]: winner["id"] = losers[0]["id"]
        mutated["result"] = json.dumps(result)
        try: verify_hand(mutated)
        except AssertionError: mutation_rejected = True
        assert mutation_rejected, "mutated winner was accepted"
        mutated = copy.deepcopy(sample)
        players, result = json.loads(mutated["players"]), json.loads(mutated["result"])
        winner = next(p for p in players if p.get("inHand") and p["id"] == result["winners"][0]["id"])
        loser = next(p for p in players if p.get("inHand") and p["id"] == losers[0]["id"])
        amount = winner["win"]
        assert amount > 0 and winner["stack"] >= amount
        winner["win"] = 0; winner["stack"] -= amount
        loser["win"] += amount; loser["stack"] += amount
        mutated["players"] = json.dumps(players)
        try: verify_hand(mutated)
        except AssertionError: player_mutation_rejected = True
        assert player_mutation_rejected, "mutated saved player win/stack was accepted"
        # Corrupt both histories consistently: conservation alone must not pass.
        mutated = copy.deepcopy(sample)
        players, result = json.loads(mutated["players"]), json.loads(mutated["result"])
        recipient = losers[0]["id"]
        total = sum(winner["amount"] for winner in result["winners"])
        winner_ids = {winner["id"] for winner in result["winners"]}
        for player in players:
            if player["id"] in winner_ids:
                player["stack"] -= player["win"]; player["win"] = 0
            elif player["id"] == recipient:
                player["stack"] += total; player["win"] += total
        for winner in result["winners"]: winner["id"] = recipient
        mutated["players"], mutated["result"] = json.dumps(players), json.dumps(result)
        try: verify_hand(mutated)
        except AssertionError: consistent_mutation_rejected = True
        assert consistent_mutation_rejected, "consistent wrong-player awards were accepted"

    print(json.dumps({"event": args.event, "hands": len(hands), "status": "pass",
                      "checks": dict(checks),
                      "mutationRejected": mutation_rejected,
                      "playerMutationRejected": player_mutation_rejected, "consistentAwardMutationRejected": consistent_mutation_rejected,
                      "limits": ["Regular Hold'em only; unsupported metadata fails closed.",
                                 "Verifies saved hand ranks and settlements, not wallet or ticket issuance."]}))


if __name__ == "__main__": main()
