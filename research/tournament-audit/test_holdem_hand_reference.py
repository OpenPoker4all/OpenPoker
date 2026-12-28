import importlib.util
import json
import pathlib
import unittest

spec = importlib.util.spec_from_file_location('reference', pathlib.Path(__file__).with_name('verify-holdem-hands.py'))
reference = importlib.util.module_from_spec(spec)
spec.loader.exec_module(reference)

def rank(cards):
    return reference.best([reference.card(card) for card in cards.split()])

class HandReferenceTest(unittest.TestCase):
    def test_royal_flush_label_and_wheel(self):
        self.assertEqual(rank('As Ks Qs Js Ts 2h 3d'), (8, 14))
        self.assertEqual(reference.hand_name(rank('As Ks Qs Js Ts 2h 3d')), 'Royal Flush')
        self.assertEqual(rank('As 2h 3c 4d 5s Kh Qc'), (4, 5))
        self.assertEqual(reference.hand_name(rank('As 2h 3c 4d 5s Kh Qc')), 'Straight')

    def test_full_house_beats_flush_and_kickers_break_pairs(self):
        self.assertGreater(rank('Qs Qh Qd Kc Ks 2h 3c'), rank('As Js 9s 8s 2s Kh Qc'))
        self.assertGreater(rank('As Ah Kd Qh 8s 3d 2c'), rank('Ac Ad Ks Jh 8d 3h 2s'))

    def test_off_suit_ten_does_not_make_royal_flush(self):
        self.assertNotEqual(reference.hand_name(rank('As Ks Qs Js Th 2h 3d')), 'Royal Flush')

    def test_six_way_all_in_can_award_one_ticket_and_leave_outside_stack(self):
        board = '2c 3d 4h 8s 9c'.split()
        holes = ['As 5s', 'Kd Qd', 'Jc Tc', '7d 6d', 'Ah Kh', 'Qc 9d']
        players = []
        hands = []
        for seat, raw in enumerate(holes):
            cards = raw.split()
            won = 6000 if seat == 0 else 0
            players.append({'id': seat + 1, 'seat': seat, 'inHand': True, 'folded': False,
                            'cards': cards, 'stack': won, 'totalBet': 1000, 'win': won})
            hands.append({'seat': seat, 'hand': reference.hand_name(reference.best(
                [reference.card(card) for card in cards + board]))})
        players.append({'id': 7, 'seat': 6, 'inHand': False, 'folded': False,
                        'cards': [], 'stack': 1000, 'totalBet': 0, 'win': 0})
        qualification = {'target': 1800, 'awards': [1], 'transfers': [],
                         'unassigned': 4200, 'removed': 1800}
        hand = {'game': 'holdem', 'pot': 6000, 'board': ' '.join(board),
                'players': json.dumps(players),
                'result': json.dumps({
                    'pot': 6000, 'rake': 0, 'board': board, 'reason': 'showdown',
                    'winners': [{'id': 1, 'amount': 6000}], 'hands': hands}),
                'meta': json.dumps({
                    'button': 0, 'tableSeats': 7, 'blinds': {'sb': 10, 'bb': 20, 'ante': 0},
                    'qualification': qualification})}
        checks = reference.verify_hand(hand)
        self.assertEqual(checks['qualifications'], 1)
        self.assertEqual(qualification['removed'] + qualification['unassigned'] + players[-1]['stack'], 7000)
        self.assertNotEqual(len(qualification['awards']), 3)

    def test_adjacent_same_eligibility_bands_merge_before_odd_chip(self):
        # A/B tie. C/D/E are folded contributors. The source layers are 5
        # (all five), 3 (A/B/E), and 2 (A/B); production merges all three
        # equal-eligibility bands before splitting 10 chips into 5/5.
        board = '2c 3d 4h 8s 9c'.split()
        players = [
            {'id': 4, 'seat': 0, 'inHand': True, 'folded': False, 'cards': ['As', '5s'], 'stack': 5, 'totalBet': 3, 'win': 5},
            {'id': 8, 'seat': 1, 'inHand': True, 'folded': False, 'cards': ['Ah', '5h'], 'stack': 5, 'totalBet': 3, 'win': 5},
            {'id': 9, 'seat': 2, 'inHand': True, 'folded': True, 'cards': ['Kd', 'Qd'], 'stack': 0, 'totalBet': 1, 'win': 0},
            {'id': 10, 'seat': 3, 'inHand': True, 'folded': True, 'cards': ['Jc', 'Tc'], 'stack': 0, 'totalBet': 1, 'win': 0},
            {'id': 11, 'seat': 4, 'inHand': True, 'folded': True, 'cards': ['7d', '6d'], 'stack': 0, 'totalBet': 2, 'win': 0},
        ]
        hand = {'game': 'holdem', 'pot': 10, 'board': ' '.join(board), 'players': json.dumps(players),
                'result': json.dumps({'pot': 10, 'rake': 0, 'board': board, 'reason': 'showdown',
                                      'winners': [{'id': 4, 'amount': 5}, {'id': 8, 'amount': 5}],
                                      'hands': [{'seat': 0, 'hand': 'Straight'}, {'seat': 1, 'hand': 'Straight'}]}),
                'meta': json.dumps({'button': 0, 'tableSeats': 5, 'blinds': {'sb': 1, 'bb': 2, 'ante': 0}})}
        checks = reference.verify_hand(hand)
        self.assertEqual(checks['sidePotBands'], 3)
        self.assertEqual(checks['oddChipAwards'], 0)

    def test_recorded_blinds_must_match_the_seats_and_sizes(self):
        blinds, seats = {'sb': 50, 'bb': 100, 'ante': 0}, lambda *ids: [{'id': i, 'seat': i, 'totalBet': 100} for i in ids]
        check = lambda players, posts, button=0: reference.verify_posts(
            players, [{'id': i, 'amount': amount} for i, amount in posts], blinds, button, 6, {})
        check(seats(0, 1, 2), [(1, 50), (2, 100)])
        check(seats(0, 1), [(0, 50), (1, 100)])  # Two players: the button posts the small blind.
        check([{'id': 0, 'seat': 0, 'totalBet': 100}, {'id': 1, 'seat': 1, 'totalBet': 30}, {'id': 2, 'seat': 2, 'totalBet': 100}], [(1, 30), (2, 100)])
        for wrong in ([(0, 50), (1, 100)], [(1, 100), (2, 50)], [(1, 50)], [(1, 50), (2, 80)], [(1, 50), (2, 0)], [(1, 50), (2, 100), (2, 100)]):
            with self.subTest(wrong=wrong), self.assertRaises(AssertionError):
                check(seats(0, 1, 2), wrong)


if __name__ == '__main__': unittest.main()
