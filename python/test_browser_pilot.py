"""Check that the simulator flies an imported demonstration like Python does."""
import json
import subprocess
import unittest
from pathlib import Path

if __package__:
    from .train import evaluate, fit
else:
    from train import evaluate, fit


FLY_JS = """
import { readFileSync } from 'node:fs';
import { Simulation } from './src/sim/engine.js';
import { TRACKS } from './src/sim/tracks.js';
import { imitationPilot, readDemonstration } from './src/sim/imitation.js';

const {model, wind, seed} = JSON.parse(readFileSync(0, 'utf8'));
const track = TRACKS.find(t => t.id === model.track);
const pilot = imitationPilot(readDemonstration(model, track, 1));
const sim = new Simulation({track, wind, seed});
while (sim.status === 'flying' && sim.elapsed < 120) sim.step(pilot(sim));
console.log(JSON.stringify({status: sim.status, splits: sim.splits}));
"""


class BrowserPilotTests(unittest.TestCase):
    def test_imported_pilot_matches_python_at_every_gate(self):
        flight = dict(model=fit("high"), wind=6, seed=42)
        expected = evaluate(**flight)
        self.assertEqual(expected["status"], "finished")

        output = subprocess.check_output(
            ["node", "--input-type=module", "-e", FLY_JS],
            cwd=Path(__file__).resolve().parents[1],
            input=json.dumps(flight, allow_nan=False), text=True, timeout=15,
        )
        actual = json.loads(output)
        self.assertEqual(actual["status"], "finished")
        self.assertEqual(len(actual["splits"]), expected["total_gates"])
        for gate, split in enumerate(expected["splits"], start=1):
            with self.subTest(gate=gate):
                self.assertAlmostEqual(actual["splits"][gate - 1], split, delta=1e-6)
