# Generates the background loops in apps/client/public/music with ACE-Step 1.5 (MIT; turbo DiT, no LM: fits 6 GB VRAM).
# Clone https://github.com/ace-step/ACE-Step-1.5, run `uv sync`, then from that folder: uv run python <this file> [track ...]
# Post-process each wav: trim the trailing silence, fade in/out, loudnorm I=-18, 96 kbps mp3 (see commit message).
import os
import sys

from acestep.handler import AceStepHandler
from acestep.inference import GenerationConfig, GenerationParams, generate_music

ROOT = os.getcwd()
OUT = os.path.join(ROOT, "out")

TRACKS = {
    "lobby": dict(
        caption="warm relaxed acoustic folk instrumental, gentle nylon guitar, soft hand percussion, light flute, cozy tavern, board game lobby background music, calm and friendly, studio polished",
        bpm=92, keyscale="G Major", seed=1101,
    ),
    "anatolia": dict(
        caption="calm Anatolian caravan instrumental, oud, ney flute, kanun, soft frame drum, Turkish makam flavour, desert silk road journey, warm and steady, background music for a strategy board game",
        bpm=96, keyscale="D Minor", seed=2202,
    ),
    "archipelago": dict(
        caption="calm adventurous sea voyage instrumental, acoustic guitar, accordion, light strings, soft hand drum, island breeze, folk maritime feel, steady and pleasant background music for a board game",
        bpm=100, keyscale="C Major", seed=3303,
    ),
    "space": dict(
        caption="calm ambient space instrumental, warm analog synth pads, soft arpeggiator, gentle pulse, airy and hopeful, cosmic exploration, unobtrusive background music for a strategy game",
        bpm=88, keyscale="A Minor", seed=4404,
    ),
}


def main() -> None:
    names = sys.argv[1:] or list(TRACKS)
    os.makedirs(OUT, exist_ok=True)
    dit = AceStepHandler()
    msg, ok = dit.initialize_service(
        project_root=os.getcwd(),
        config_path="acestep-v15-turbo",
        device="cuda",
        offload_to_cpu=True,
        quantization="int8_weight_only",
    )
    print(msg)
    if not ok:
        sys.exit(1)
    for name in names:
        t = TRACKS[name]
        params = GenerationParams(
            caption=t["caption"], lyrics="[Instrumental]", instrumental=True,
            bpm=t["bpm"], keyscale=t["keyscale"], timesignature="4", duration=95,
            inference_steps=8, shift=3.0, seed=t["seed"], thinking=False,
            use_cot_metas=False, use_cot_caption=False, use_cot_language=False,
        )
        config = GenerationConfig(batch_size=1, use_random_seed=False, seeds=[t["seed"]], audio_format="wav")
        res = generate_music(dit, None, params, config, save_dir=os.path.join(OUT, name))
        print(name, "ok" if res.success else f"FAILED: {res.error}", [a.get("path") for a in res.audios] if res.success else "")


if __name__ == "__main__":
    main()
