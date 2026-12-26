// Garde le jeu sur l'appareil pour jouer sans connexion. Modèle rempli par tools/web/site.py.
// Un seul rangement : les gros fichiers portent une empreinte dans leur nom, donc un nom ne change jamais de contenu, et plusieurs
// versions cohabitent sans se mélanger. La page d'une version n'est rangée (version/<numéro>) qu'une fois tous ses fichiers présents.
'use strict';
const BUILD = '8d6dd0c7d069';
const FILES = ["moteur-a618834b0ba6.js", "moteur-a618834b0ba6.wasm", "moteur-a618834b0ba6.audio.worklet.js", "moteur-a618834b0ba6.audio.position.worklet.js", "jeu-8429ace16580.pck", "icon-180.png", "icon-192.png", "icon-512.png", "manifest.webmanifest"];
const ROOT = self.registration.scope;
// L'adresse du dossier fait partie du nom : sur github.io, plusieurs sites partagent le même stockage.
const STORE = `ironhaul ${ROOT}`;
const FIXED = /^(moteur|jeu)-[0-9a-f]{12}\./;
const PATIENCE = 3000;
const WAIT = 25000;

const page = (build) => `${ROOT}version/${build}`;
const find = (cache, url) => cache.match(url, { ignoreVary: true });

/** Pendant une mise à jour, la page ouverte demande déjà les gros fichiers à l'ancien sw.js, qui les range : attendre qu'ils arrivent
 *  plutôt que de les télécharger une seconde fois. Sans nouvelle au bout de `WAIT`, on les demande. */
async function awaited(cache, name, until) {
	while (!await find(cache, ROOT + name)) {
		if (!self.registration.active || Date.now() > until) return false;
		await new Promise((resolve) => setTimeout(resolve, 500));
	}
	return true;
}

async function fill() {
	const cache = await caches.open(STORE);
	const until = Date.now() + WAIT;
	for (const name of FILES) {
		if (FIXED.test(name) && await awaited(cache, name, until)) continue;
		const answer = await fetch(ROOT + name, { cache: FIXED.test(name) ? 'default' : 'no-cache' });
		if (!answer.ok) throw new Error(`${name} : ${answer.status}`);
		await cache.put(ROOT + name, answer);
	}
	const answer = await fetch(ROOT, { cache: 'no-cache' });
	const text = await answer.text();
	// L'hébergeur peut servir un instant l'ancienne page avec le nouveau sw.js : on recommencera au prochain lancement.
	if (!answer.ok || !text.includes(`'${BUILD}'`)) throw new Error('La page et sw.js ne sont pas de la même version.');
	await cache.put(page(BUILD), new Response(text, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }));
}

/** Efface ce qui n'appartient pas à cette version. */
async function clean() {
	const cache = await caches.open(STORE);
	if (!await cache.match(page(BUILD))) return;
	const keep = new Set([page(BUILD), ...FILES.map((name) => ROOT + name)]);
	for (const request of await cache.keys()) {
		if (!keep.has(request.url)) await cache.delete(request);
	}
}

async function keptPage(cache) {
	const own = await cache.match(page(BUILD));
	if (own) return own;
	const other = (await cache.keys()).filter((r) => r.url.startsWith(page(''))).pop();
	return other && cache.match(other);
}

/** La page : le réseau d'abord, pour voir une nouvelle version dès le lancement ; sinon celle de l'appareil. */
async function open(url) {
	const cache = await caches.open(STORE);
	const wanted = url.searchParams.get('version');
	const asked = wanted && await cache.match(page(wanted));
	if (asked) return asked;
	const kept = await keptPage(cache);
	const online = fetch(url.href, { cache: 'no-cache', redirect: 'manual', credentials: 'same-origin' });
	if (!kept) return online;
	const late = new Promise((resolve) => setTimeout(resolve, PATIENCE));
	const answer = await Promise.race([online.catch(() => null), late]);
	// Une redirection (page de connexion de l'hébergeur) est rendue telle quelle au navigateur.
	return answer && (answer.ok || answer.type === 'opaqueredirect') ? answer : kept;
}

async function fixed(event, url) {
	const cache = await caches.open(STORE);
	const kept = await find(cache, url);
	if (kept) return kept;
	const answer = await fetch(event.request);
	if (answer.status === 200) event.waitUntil(cache.put(url, answer.clone()).catch(() => {}));
	return answer;
}

async function small(event, url) {
	try {
		const answer = await fetch(event.request);
		if (answer.ok) return answer;
	} catch (e) { /* hors ligne */ }
	return await find(await caches.open(STORE), url) || Response.error();
}

self.addEventListener('install', (event) => {
	self.skipWaiting();
	event.waitUntil(fill());
});
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('message', (event) => {
	if (event.data && event.data.started === BUILD) event.waitUntil(clean());
});
self.addEventListener('fetch', (event) => {
	const url = new URL(event.request.url);
	const plain = url.origin + url.pathname;
	if (event.request.method !== 'GET' || !plain.startsWith(ROOT)) return;
	const name = plain.slice(ROOT.length);
	if (event.request.mode === 'navigate') {
		if (name === '' || name === 'index.html') event.respondWith(open(url));
	} else if (FIXED.test(name)) {
		event.respondWith(fixed(event, plain));
	} else if (FILES.includes(name)) {
		event.respondWith(small(event, plain));
	}
});
