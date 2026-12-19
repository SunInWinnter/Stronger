# NOTICE — Third-Party Materials / 第三方素材说明

Stronger's **own source code, documentation and original content** (HTML/CSS/JS, Android Java
code, scripts, docs, plan/warm-up data, UI/logo) are licensed under the **MIT License** — see
[`LICENSE`](LICENSE).

Some bundled files are **third-party materials** that are **NOT covered by that MIT license**.
They remain subject to their own terms; the notices below are kept for attribution and
compliance. Files listed under "licenses/" contain the upstream license texts.

> 摘要：Stronger 自己的代码/文档/原创内容用 MIT 协议；下面列出的第三方素材（Gym Visual 动图、
> hasaneyldrm 数据集、free-exercise-db、three.js、3d66 人体模型、图片等）**不在 MIT 范围内**，
> 各自遵循原许可或原权利人的条款。**再分发/商业使用前请先确认对应许可。**

## 1. Exercise GIFs — © Gym visual (NOT MIT)

- **Files:** `assets/gifs/*.gif` (1324 files, all 180×180), copied into
  `android/app/src/main/assets/www/assets/gifs/` and the APK.
- **Copyright:** © Gym visual — <https://gymvisual.com/> (attribution required, keep it intact).
- **Source:** the media of
  [hasaneyldrm/exercises-dataset](https://github.com/hasaneyldrm/exercises-dataset), which
  redistributes them **with Gym visual's permission** at 180×180 only.
- **Terms:** Gym visual's Terms & Conditions of Use —
  <https://gymvisual.com/content/3-terms-and-conditions-of-use>. The upstream
  [`NOTICE.md`](licenses/exercises-dataset-NOTICE.md) says: *"Cloning this repository does not
  grant you any license to the media; obtain your own from Gym visual."*
- **What this means for you:** the MIT license of Stronger **does NOT apply to these GIFs**.
  Keep the attribution "© Gym visual — https://gymvisual.com/" on every use, and respect the
  180×180 resolution limit. If you redistribute them (including inside the APK or in a
  commercial product), review Gym Visual's terms and obtain your own license where required.
- In the app, each exercise record carries an attribution field and the detail dialog shows
  "来源" with this attribution. The demo video in the GitHub Release also shows the UI with
  these GIFs.

## 2. Exercise dataset — MIT (© 2026 Hasan Emir Yıldırım), media excluded

- **Files:** `assets/data/exercises.json` (derived and merged; also inside the APK).
- **Source:** [hasaneyldrm/exercises-dataset](https://github.com/hasaneyldrm/exercises-dataset).
  Its **data** (names, categories, body parts, equipment, targets, muscle groups, multilingual
  instructions) is under the **MIT License**, Copyright (c) 2026 Hasan Emir Yıldırım — see
  [`licenses/exercises-dataset-LICENSE.txt`](licenses/exercises-dataset-LICENSE.txt) (the MIT
  text includes a **MEDIA EXCEPTION**: the MIT license covers only code, tooling, dataset
  structure and instruction text/translations, **not** the images/videos).
- **Stronger's changes** (e.g. 29 cardio exercises' Chinese names, target/secondary mappings,
  `source` / `levelFrom` / `techniqueFrom` fields, merging and cleaning) are released under
  Stronger's MIT license.
- The upstream media notice is copied to
  [`licenses/exercises-dataset-NOTICE.md`](licenses/exercises-dataset-NOTICE.md).

## 3. free-exercise-db — The Unlicense (public domain)

- **Used for:** `level` (难度) and `mechanic` (复合/孤立) fields of a subset of exercises;
  records mark this in `source.levelFrom = "free-exercise-db"`.
- **Source:** [yuhonas/free-exercise-db](https://github.com/yuhonas/free-exercise-db), released
  under **The Unlicense** — see
  [`licenses/free-exercise-db-UNLICENSE.txt`](licenses/free-exercise-db-UNLICENSE.txt).

## 4. three.js — MIT (bundled)

- **File:** `assets/vendor/three.min.js` (also inside the APK). Its header says
  "Copyright 2010-2023 Three.js Authors / SPDX-License-Identifier: MIT".
- **Text:** [`licenses/three.js-LICENSE.txt`](licenses/three.js-LICENSE.txt).

## 5. 3D body mesh — source: 3d66 model, license NOT confirmed

- **Files:** `assets/models/body.bin` (61 万顶点) and `assets/models/muscles.json` (generated on
  it by `scripts/place_muscles.py`), both bundled in the APK.
- `body.bin` was **converted from an OBJ model from 3d66** (see the header of
  `assets/js/figure3d.js`). The original model's license terms have **not been verified**, and
  it is **not covered by Stronger's MIT license**.
- **Before public/commercial redistribution, the copyright holder should confirm the 3d66
  license (or replace this mesh with one that explicitly permits redistribution).** If it
  cannot be confirmed, remove `body.bin`/`muscles.json` from the repository and releases and
  use the SVG fallback figures (`assets/figures/*.svg`) instead.

## 6. Repository-only images (NOT bundled in the APK)

- `assets/img/anatomy-*.png` — Wikimedia Commons, *Bougle, Human muscular system*
  (public domain, based on Gray's Anatomy 1918), per README.
- `assets/img/reference-male.png` — derived by `scripts/make_male_reference.py` from an uploaded
  reference drawing; the original drawing's license should be confirmed by the copyright holder.
- `肌肉展示图.jpeg` — repository showcase image; its provenance/license should be confirmed by
  the copyright holder.

## 7. References (not copied)

- The ACE Fitness Exercise Library and the NSCA *Exercise Technique Manual for Resistance
  Training* are cited as references for the Chinese technique wording. No content is copied from
  them; there is no affiliation with or endorsement by ACE or NSCA. The names and exercise
  selection are the author's own.
- Warm-up/cooldown library (`assets/data/warmups.json`), plan structure, icons/logo, UI and
  Android code are original to Stronger and licensed under MIT.

## 8. How the MIT license applies to the APK / Release

- The MIT license permits anyone to **use, copy, modify, merge, publish, distribute,
  sublicense and/or sell** copies of the **code**, provided the copyright notice and permission
  notice are kept. The software is provided **"AS IS", without warranty of any kind** — the
  authors are not liable for misuse or injuries; this is a fitness record/bookkeeping tool, not
  medical advice.
- The published **APK / Release assets may be downloaded, installed and used** under these
  terms. They are provided for free, without any warranty. Third-party materials inside them
  (GIFs, dataset, three.js, the 3D mesh) remain under their own terms as described above.
- Before removing or changing a license: MIT rights already granted cannot be revoked for
  copies already distributed; later versions may be relicensed by the copyright holder, but
  third-party materials keep their own terms in any case.

## Questions

Open an issue on the repository: <https://github.com/SunInWinnter/Stronger/issues>.
