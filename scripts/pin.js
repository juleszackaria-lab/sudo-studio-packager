#!/usr/bin/env node
/**
 * H1-F (audit 7.8) : epinglage automatise des references de paquet.
 *
 * Probleme : l'epinglage se faisait a la main. Trois valeurs en tete de
 * .github/workflows/03-package.yml (SUDO_STUDIO_REF, BACKEND_RUN_ID,
 * RUNTIME_RUN_ID) doivent designer LE MEME commit, et un oubli se paie d'un
 * paquet construit sur des binaires d'un autre commit (le garde-fou du
 * workflow le refuse, mais on l'apprend apres 20 minutes de CI).
 *
 * Ce script :
 *   1. lit la tete de `main` de Sudo-studio (ou -Ref <sha>) ;
 *   2. cherche les derniers runs VERTS des workflows 01 et 02 construits sur
 *      EXACTEMENT ce SHA ;
 *   3. reecrit le bloc d'epinglage de 03-package.yml et affiche le diff ;
 *   4. ne fait RIEN par defaut : il faut -Write (essai a blanc sinon).
 *
 * Jeton : variable d'environnement GITHUB_TOKEN (ou GH_TOKEN). Il n'est
 * JAMAIS ecrit sur disque, jamais affiche, jamais commite.
 *
 * Usage :
 *   GITHUB_TOKEN=... node scripts/pin.js              # essai a blanc (diff seul)
 *   GITHUB_TOKEN=... node scripts/pin.js -Write       # ecrit le fichier
 *   GITHUB_TOKEN=... node scripts/pin.js -Ref <sha>   # epingle un commit precis
 *   GITHUB_TOKEN=... node scripts/pin.js -Repo owner/name
 *
 * ASCII only.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const https = require('https');

const OWNER_REPO = process.env.SUDO_STUDIO_REPO || 'juleszackaria-lab/Sudo-studio';
const WORKFLOW_FILE = path.resolve(__dirname, '..', '.github', 'workflows', '03-package.yml');

function arg(name, def) {
  const i = process.argv.indexOf(name);
  return i === -1 ? def : process.argv[i + 1];
}
function flag(name) { return process.argv.indexOf(name) !== -1; }

function token() {
  const t = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
  if (!t) {
    console.error('[FAIL] aucun jeton : posez GITHUB_TOKEN dans l environnement (jamais sur le disque).');
    process.exit(2);
  }
  return t;
}

function api(urlPath, tok) {
  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: 'api.github.com',
      path: urlPath,
      method: 'GET',
      headers: {
        'Authorization': 'Bearer ' + tok,
        'Accept': 'application/vnd.github+json',
        'User-Agent': 'sudo-studio-pin',
        'X-GitHub-Api-Version': '2022-11-28',
      },
    }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => {
        if (res.statusCode >= 400) return reject(new Error('HTTP ' + res.statusCode + ' sur ' + urlPath + ' : ' + body.slice(0, 200)));
        try { resolve(JSON.parse(body)); } catch (e) { reject(new Error('JSON invalide sur ' + urlPath)); }
      });
    });
    req.on('error', reject);
    req.setTimeout(30000, () => req.destroy(new Error('delai depasse')));
    req.end();
  });
}

async function headSha(tok, repo) {
  const d = await api('/repos/' + repo + '/commits/main', tok);
  return d.sha;
}

/** Dernier run vert d'un workflow construit sur ce SHA exact. */
async function lastGreenRun(tok, repo, workflowFile, sha) {
  const runs = await api('/repos/' + repo + '/actions/workflows/' + workflowFile + '/runs?per_page=40&branch=main', tok);
  const list = (runs.workflow_runs || []).filter((r) => r.head_sha === sha);
  const green = list.filter((r) => r.conclusion === 'success');
  if (green.length === 0) {
    const seen = list.map((r) => r.id + ':' + r.status + '/' + (r.conclusion || '-')).join(', ');
    return { run: null, reason: 'aucun run vert sur ' + sha.slice(0, 7) + (seen ? ' (vus : ' + seen + ')' : ' (aucun run sur ce commit)') };
  }
  green.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  return { run: green[0], reason: '' };
}

function renderBlock(sha, backendId, runtimeId, previous) {
  const lines = [
    '  BACKEND_RUN_ID: "' + backendId + '"',
    '  RUNTIME_RUN_ID: "' + runtimeId + '"',
    '  SUDO_STUDIO_REF: "' + sha + '"' + (previous && previous !== sha ? ' # H1-F ; ancien : "' + previous + '"' : ''),
  ];
  return lines.join('\n');
}

function currentValues(text) {
  const be = /^\s*BACKEND_RUN_ID:\s*"([^"]*)"/m.exec(text);
  const rt = /^\s*RUNTIME_RUN_ID:\s*"([^"]*)"/m.exec(text);
  const ref = /^\s*SUDO_STUDIO_REF:\s*"([^"]*)"/m.exec(text);
  return {
    backend: be ? be[1] : null,
    runtime: rt ? rt[1] : null,
    ref: ref ? ref[1] : null,
  };
}

async function main() {
  const tok = token();
  const repo = arg('-Repo', OWNER_REPO);
  const write = flag('-Write');
  let ref = arg('-Ref', '');

  let text;
  try { text = fs.readFileSync(WORKFLOW_FILE, 'utf8'); } catch (e) {
    console.error('[FAIL] ' + WORKFLOW_FILE + ' illisible : ' + e.message);
    process.exit(3);
  }
  const before = currentValues(text);
  if (!before.backend || !before.runtime || !before.ref) {
    console.error('[FAIL] bloc d epinglage introuvable dans 03-package.yml (BACKEND_RUN_ID / RUNTIME_RUN_ID / SUDO_STUDIO_REF).');
    process.exit(4);
  }

  if (!ref) {
    ref = await headSha(tok, repo);
    console.log('[INFO] tete de main de ' + repo + ' = ' + ref);
  } else {
    console.log('[INFO] commit demande = ' + ref);
  }

  const be = await lastGreenRun(tok, repo, '01-backend-build.yml', ref);
  const rt = await lastGreenRun(tok, repo, '02-runtime-build.yml', ref);
  if (!be.run || !rt.run) {
    if (be.reason) console.log('[ATTN] 01 : ' + be.reason);
    if (rt.reason) console.log('[ATTN] 02 : ' + rt.reason);
    console.error('[FAIL] pas d epinglage possible : les deux runs verts doivent exister sur le meme SHA.');
    console.log('        Lancer 01 et 02 sur ' + ref.slice(0, 7) + ' puis relancer ce script.');
    process.exit(5);
  }
  console.log('[OK] 01 vert : run ' + be.run.id + ' (' + be.run.created_at + ')');
  console.log('[OK] 02 vert : run ' + rt.run.id + ' (' + rt.run.created_at + ')');

  // Les trois lignes ne sont pas forcement contigues (des commentaires
  // peuvent s'intercaler) : on remplace chaque valeur independamment, sans
  // deplacer ni supprimer aucun commentaire.
  const updated = text
    .replace(/^(\s*)BACKEND_RUN_ID:\s*"[^"]*"/m, '$1BACKEND_RUN_ID: "' + String(be.run.id) + '"')
    .replace(/^(\s*)RUNTIME_RUN_ID:\s*"[^"]*"/m, '$1RUNTIME_RUN_ID: "' + String(rt.run.id) + '"')
    .replace(/^(\s*)SUDO_STUDIO_REF:\s*"[^"]*"/m,
      '$1SUDO_STUDIO_REF: "' + ref + '"' + (before.ref && before.ref !== ref ? ' # H1-F ; ancien : "' + before.ref + '"' : ''));
  if (updated === text && (before.backend !== String(be.run.id) || before.runtime !== String(rt.run.id) || before.ref !== ref)) {
    console.error('[FAIL] reecriture impossible : verifier la forme du bloc d epinglage.');
    process.exit(6);
  }

  console.log('');
  console.log('--- avant ---');
  console.log(renderBlock(before.ref, before.backend, before.runtime, null));
  console.log('--- apres ---');
  console.log(renderBlock(ref, String(be.run.id), String(rt.run.id), before.ref));
  console.log('');

  if (updated === text) {
    console.log('[OK] deja a jour : rien a changer.');
    return;
  }
  if (!write) {
    console.log('[ESSAI A BLANC] aucun fichier ecrit. Relancer avec -Write pour appliquer.');
    return;
  }
  fs.writeFileSync(WORKFLOW_FILE, updated);
  console.log('[ECRIT] ' + path.relative(process.cwd(), WORKFLOW_FILE));
  console.log('        Relire le diff (git diff), puis committer et lancer « SudoStudio Stable Build ».');
}

main().catch((e) => {
  console.error('[FAIL] ' + (e && e.message ? e.message : e));
  process.exit(1);
});
