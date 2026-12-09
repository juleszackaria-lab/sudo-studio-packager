# sudo-studio-packager

Ce depot construit les paquets de Sudo Studio a partir de binaires DEJA
construits et testes dans le depot produit (`juleszackaria-lab/Sudo-studio`).
Il ne compile rien lui-meme et ne devine jamais quoi assembler : trois valeurs
epinglees decident de tout (voir `docs/REPOS.md`).

## Workflows

| Fichier | Role | Etat |
|---|---|---|
| `03-package.yml` | « SudoStudio Stable Build » : installateur Windows + fumee sur le paquet installe | actif |
| `04-package-linux.yml` | paquets Linux | gele jusqu'a la phase Linux |
| `05-linux-smoke.yml` | fumee Linux | gele jusqu'a la phase Linux |
| `test.yml` | banc du keygen de licence | actif |

## Epingler une nouvelle reference

Le geste est scripte (H1-F, audit 7.8). Le jeton vient d'une variable
d'environnement : il n'est jamais ecrit sur le disque, jamais commite, jamais
affiche.

```bash
export GITHUB_TOKEN=...            # jamais dans un fichier du depot
node scripts/pin.js                # ESSAI A BLANC : affiche le diff, n'ecrit rien
node scripts/pin.js -Write         # applique
git diff .github/workflows/03-package.yml
```

Ce que fait `scripts/pin.js` :

1. lit la tete de `main` de Sudo-studio (`-Ref <sha>` pour un commit precis,
   `-Repo owner/name` pour un autre depot) ;
2. cherche les derniers runs VERTS de `01-backend-build.yml` et
   `02-runtime-build.yml` construits sur **exactement** ce SHA ;
3. refuse (code 5) si l'un des deux manque : on ne fabrique pas un paquet a
   partir d'un commit dont les binaires n'existent pas ;
4. reecrit `BACKEND_RUN_ID`, `RUNTIME_RUN_ID` et `SUDO_STUDIO_REF` **ensemble**,
   affiche avant/apres et ne touche a rien sans `-Write`.

## Garde-fous du paquet

- **references** : le workflow verifie que les runs 01/02 sont verts et
  construits sur `SUDO_STUDIO_REF` (sinon il refuse) ;
- **sources uniques (H1-E)** : la table des editions du keygen de ce depot est
  comparee, contenu en main, a `editions.json` du commit epingle, et la version
  de l'installateur doit egaler `version.json` ;
- **scripts PowerShell** : chaque `.ps1` est analyse avant construction ;
- **fumee** : le paquet installe est lance et 22 controles doivent passer
  (panneaux, agent, manifeste, n_ctx, desinstallation).

## Cle de licence

`license-keygen.js` genere et verifie les cles d'edition (Ed25519). La cle
privee n'est **pas** dans ce depot : voir `docs/REPOS.md`.

## Ce que ce depot ne fait pas

- pas de signature de l'installateur (decision commerciale, hors H1) ;
- pas de paquet Linux (gele, decision de l'utilisateur) ;
- pas de version produit : elle vient de `version.json` du depot produit.
