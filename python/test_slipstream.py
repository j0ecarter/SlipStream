"""Cross-runtime tests, run from the project root with unittest discover."""
import json
import math
import unittest
from unittest.mock import Mock

if __package__:
    from .slipstream import FlightEnv
    from .train import evaluate, fit, load_model
else:
    from slipstream import FlightEnv
    from train import evaluate, fit, load_model


class FlightTests(unittest.TestCase):
    def test_action_repeat_and_reward(self):
        with FlightEnv(repeat=4, wind=2) as slow, FlightEnv(repeat=1, wind=2) as fast:
            self.assertEqual(slow.reset(), fast.reset())
            for command in ([1, 0, 0, 0], [0, 0.75, -1, 0.5], [0, 0, 1, 0]):
                expected_reward = 0
                for _ in range(4):
                    obs, reward, ended, timeout, info = fast.step(command)
                    expected_reward += reward
                actual, summed, terminated, truncated, meta = slow.step(command)
                self.assertAlmostEqual(summed, expected_reward)
                self.assertEqual((actual, terminated, truncated, meta),
                                 (obs, ended, timeout, info))

    def test_reset_uses_repeatable_weather(self):
        with FlightEnv(wind=5, repeat=60) as env:
            def sample(seed):
                env.reset(seed=seed)
                return env.step_expert()
            first = sample(15)
            self.assertNotEqual(first[0]["wind"], sample(16)[0]["wind"])
            self.assertEqual(first, sample(15))

    def test_query_expert_has_no_side_effects(self):
        with FlightEnv(wind=4, repeat=1) as env:
            env.reset()
            action = env.expert_action()
            self.assertEqual(action, env.expert_action())
            actual = env.step(action)
            env.reset()
            self.assertEqual(actual, env.step_expert())

    def test_exact_timeout_and_reset(self):
        with FlightEnv(max_seconds=0.05, repeat=4) as env:
            with self.assertRaises(RuntimeError):
                env.step_expert()
            env.reset()
            self.assertFalse(env.step_expert()[3])
            _, _, done, truncated, info = env.step_expert()
            self.assertFalse(done)
            self.assertTrue(truncated)
            self.assertEqual(info["status"], "timeout")
            self.assertEqual(info["ticks"], 6)
            self.assertAlmostEqual(info["elapsed"], 0.05)
            with self.assertRaises(RuntimeError):
                env.step_expert()
            self.assertEqual(env.reset()[1]["ticks"], 0)
        env.close()
        with self.assertRaises(RuntimeError):
            env.reset()

    def test_fractional_tick_limits(self):
        for seconds, ticks in ((23 / 120, 23), (23.2 / 120, 24), (0.0001, 1)):
            with FlightEnv(max_seconds=seconds, repeat=120) as env:
                env.reset()
                _, _, _, timeout, info = env.step_expert()
                self.assertTrue(timeout)
                self.assertEqual(info["ticks"], ticks)

    def test_crash_stops_inside_repeat(self):
        with FlightEnv(repeat=120) as env:
            env.reset()
            for _ in range(3):
                _, _, done, truncated, info = env.step([0, 0, 0, -1])
                if done:
                    break
            self.assertTrue(done)
            self.assertFalse(truncated)
            self.assertEqual(info["status"], "crashed")
            self.assertTrue(info["reason"])
            self.assertLess(info["elapsed"], 3.0)

    def test_invalid_values_do_not_move_vehicle(self):
        with FlightEnv(repeat=1) as env:
            for seed in (-1, 2 ** 32):
                with self.assertRaises(ValueError):
                    env.reset(seed=seed)
            env.reset(seed=0)
            for action in ([], [0] * 5, [2, 0, 0, 0],
                           [math.nan, 0, 0, 0], [0, math.inf, 0, 0]):
                with self.assertRaises(ValueError):
                    env.step(action)
            self.assertEqual(env.step_expert()[4]["ticks"], 1)
        for kwargs in (dict(track="unknown"), dict(laps=0), dict(wind=7),
                       dict(repeat=0), dict(max_seconds=0), dict(policy={"typo": 1})):
            with self.subTest(options=kwargs), FlightEnv(**kwargs) as env:
                with self.assertRaises(ValueError):
                    env.reset()

    def test_multi_lap_expert_and_policy(self):
        with FlightEnv(laps=2, wind=3, policy={"cruise": 8}, repeat=120) as env:
            env.reset()
            while True:
                obs, _, done, truncated, info = env.step_expert()
                if done or truncated:
                    break
            self.assertEqual(info["status"], "finished")
            self.assertEqual(obs["passed"], info["total_gates"])
            self.assertEqual(len(info["splits"]), obs["passed"])
            self.assertEqual(info["splits"], sorted(info["splits"]))
            self.assertEqual(len(info["clearances"]), obs["passed"])
            self.assertGreater(min(info["clearances"]), 0)

    def test_invalid_model_is_rejected(self):
        path = Mock()
        for data in ({}, {"version": 1, "track": "alpine", "segments": [[]]},
                     {"version": 1, "track": "alpine", "segments": [[{}]]}):
            path.read_text.return_value = json.dumps(data)
            with self.assertRaises(ValueError):
                load_model(path)

    def test_imitation_after_json_round_trip(self):
        for track in ("alpine", "switchback", "high"):
            with self.subTest(track=track):
                path = Mock()
                path.read_text.return_value = json.dumps(fit(track), allow_nan=False)
                model = load_model(path)
                result = evaluate(model, wind=3, seed=2718)
                self.assertEqual(result["status"], "finished", result)
                self.assertEqual(result["passed"], result["total_gates"])


if __name__ == "__main__":
    unittest.main()
