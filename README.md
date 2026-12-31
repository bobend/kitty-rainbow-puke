# Kitty Rainbow Puke 3D

En absurd, fotorealistisk 3D WebGL2 raymarching-feberdrøm hvor tre killinger morpher gennem syrede former, spiser deres egen hale som levende Ouroboros-ringe og kaster glinsende flydende regnbuer op, som de danser lystigt hen ad i takt til glad elektronisk musik.

## Funktioner

- **Fotorealistisk WebGL2 SDF Raymarching** (100% uden eksterne afhængigheder):
  - Anisotropisk mikropels-shading (Ginger Tabby, Cream Ragdoll & Silver Shorthair), subsurface-scattering i lyserøde ører, knurhår og blanke glasøjne med beat-reaktive lodrette kattepupiller.
  - **5 absurde morph-former**:
    1. **Regnbue-Bræk Dans** — Dansende killinger med glinsende regnbuestrøm fra munden ned i regnbuevejen.
    2. **Hale-Spiser Ouroboros** — Rullende pels-donuts hvor killingerne bider sig selv i halen med regnbuegnister.
    3. **Harmonika-Killing** — Lang harmonika-slangekilling med ekstra dansende poter.
    4. **Kosmisk Ballon** — Oppustet flydende pelsballon med store øjne og små sparkende poter.
    5. **Smelte-Möbius** — Surrealistisk Dalí/Möbius-feberdrøm.
  - **Multi-pass HDR Bloom**, beat-synkroniseret kromatisk aberration, ACES Filmic tone mapping og en pulserende drømmeverden der vibrerer i takt til bassen.
- **Glad Elektronisk Musik (Web Audio API, 132 BPM)**:
  - Procedurel synthesizer med 909-kick, klap, hi-hats, bouncende oktav-bas, sidechain-pumpede akkorder, krystal-arpeggio og en legende "Meow-Synth"-melodi.
  - Live FFT-spektrumanalyse styrer verdens vibrationer, regnbueglød og pupiller i realtid.

## Kør lokalt

Åbn mappen via en vilkårlig statisk webserver (f.eks. Python eller Node):

```bash
python3 -m http.server 8080
```

Og besøg `http://localhost:8080`.

### Genveje

- **Træk med musen**: Drej kameraet
- **Scroll**: Zoom ind/ud
- **Dobbeltklik**: Nulstil kamera
- **Mellemrum**: Start / pause musik
- **0–5**: Skift morph-form
- **H**: Skjul / vis brugerfladen

## Hosting på GitHub Pages

Workflow'et [`.github/workflows/deploy-pages.yml`](.github/workflows/deploy-pages.yml) kører automatisk CI-syntakstjek på alle pull requests og deployer den statiske 3D-demo til GitHub Pages ved hvert push til `main` (eller manuelt via **Actions → CI & Deploy til GitHub Pages → Run workflow**).

1. Gå til **Settings → Pages** på GitHub-repo'et.
2. Under **Build and deployment → Source**, vælg **GitHub Actions**.
3. Efter push til `main` udgives demoen på `https://bobend.github.io/kitty-rainbow-puke/`.