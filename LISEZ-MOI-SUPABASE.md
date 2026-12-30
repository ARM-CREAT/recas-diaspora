# RECAS sur Supabase — installation pas à pas (≈ 15 minutes)

Tout est remplacé par Supabase : adhérents, cotisations, réglages du site, messages, photos, vidéos, fichiers, compte administrateur.
Le site reste un simple dossier de fichiers (GitHub → Vercel), comme avant.

## 1. Créer le projet Supabase
1. https://supabase.com/dashboard → **New project** → nom : `recas` → choisir une région d'Europe (ex. *West EU – Paris/Frankfurt*) → mot de passe de base de données (à garder) → **Create**.
2. Attendre que le projet soit prêt (1–2 min).

## 2. Installer la base (1 copier-coller)
1. Menu **SQL Editor** → **New query**.
2. Ouvrir le fichier `supabase/01-INSTALLER-TOUT.sql`, tout copier, coller, cliquer **Run**.
3. Message attendu : *Success. No rows returned*. (Vous pouvez le relancer sans risque.)

## 3. Créer le compte administrateur
1. Menu **Authentication → Users → Add user → Create new user**.
2. E-mail : `admin1@recas.app` · mot de passe : choisissez-en un solide (8 caractères minimum) · cochez **Auto Confirm User** → **Create**.
3. Retour dans **SQL Editor** → coller `supabase/02-devenir-admin.sql` → **Run**. Résultat : *OK : admin1@recas.app est administrateur*.
4. (Recommandé) **Authentication → Sign In / Providers** → désactiver **Allow new users to sign up** : personne d'autre ne pourra créer de compte.

Sur le site, on se connecte avec l'identifiant `admin1` (le site ajoute `@recas.app`) et ce mot de passe.

## 4. Relier le site à Supabase (2 valeurs)
1. **Project Settings → API Keys** (ou bouton **Connect**) : copier
   - **Project URL** (`https://xxxx.supabase.co`)
   - **Publishable key** (`sb_publishable_…`) — ou l'ancienne clé *anon public*.
2. Ouvrir `supabase-config.js` et remplacer :
   - `https://VOTRE-PROJET.supabase.co` → votre Project URL
   - `VOTRE_CLE_PUBLISHABLE` → votre clé publishable
3. 🔒 Ne mettez **jamais** la clé *secret* / *service_role* dans le site. La clé publishable est faite pour être publique : la sécurité vient des règles de la base (déjà installées à l'étape 2).

## 5. Déployer (GitHub → Vercel)
1. Dans le dépôt GitHub du site, **supprimer** l'ancien `firebase-config.js`.
2. Glisser-déposer **tous** les fichiers du dossier `recas-deploy` (index.html, supabase-config.js, recas-scale.js, recas-media.js, sw.js, manifest.json, icônes, robots.txt, sitemap.xml). Le dossier `supabase/` peut rester dans le dépôt (il ne sert pas au site) ou être gardé chez vous.
3. Vercel redéploie tout seul. Ouvrez le site, faites **Ctrl+F5** une fois (ou fermez/rouvrez l'application installée) pour prendre le nouveau service worker.

## 6. Reprendre les anciennes données
Le projet Firebase supprimé n'existe plus. Si vous avez un fichier de sauvegarde `RECAS-backup-….json` :
**Admin → Export → Restaurer une sauvegarde** : les adhérents, cotisations et réglages sont réimportés par lots, les compteurs recalculés.
Les données restées dans un appareil (ancienne version) : **Paramètres → Importer les données de cet appareil**.

## Ce qui change / à savoir
- **Taille des fichiers** : le plan gratuit Supabase limite chaque fichier à **50 Mo**. Le site refuse au-delà et la caméra s'arrête avant la limite. Plan Pro : augmentez la limite (Storage → Settings) puis mettez `RECAS_MAX_VIDEO_MB` dans `supabase-config.js`.
- **Espace membre** : il demande maintenant le **numéro + le téléphone** donné à l'inscription (protège les données des adhérents).
- **Liste publique des membres** : nom, pays, ville, statut — jamais téléphone, e-mail ni adresse (réservés à l'admin).
- **Compteurs** : ils sont tenus à jour par la base ; bouton « Recalculer » dans Paramètres en cas de doute.
- **Pas de limite de CAPTCHA** sur l'inscription/contact : si vous recevez du spam, activez la protection CAPTCHA de Supabase Auth ou demandez-moi d'ajouter une limite.
- **Sauvegardes** : plan gratuit = pas de sauvegarde automatique conservée → téléchargez régulièrement le JSON (Admin → Export).
- Plan gratuit : le projet est **mis en pause après 7 jours sans activité** (se réveille en un clic dans le tableau de bord) ; Pro évite cela.

## Fichiers
| Fichier | Rôle |
|---|---|
| `supabase/01-INSTALLER-TOUT.sql` | tables, compteurs, sécurité, fonctions, stockage |
| `supabase/02-devenir-admin.sql` | donne le rôle admin au compte créé |
| `supabase/migrations/*.sql` | mêmes scripts séparés (pour la CLI Supabase) |
| `supabase-config.js` | **à remplir** : URL + clé publishable ; connexion admin ; synchro temps réel |
| `recas-scale.js` | adhérents/cotisations paginés (millions), exports, restauration |
| `recas-media.js` | liens réseaux sociaux, envoi vidéos/fichiers/photos, caméra |
| `index.html`, `sw.js`, … | le site (SDK Supabase 2.120.0 figé) |


---

# 🆕 Mise à jour « application moderne » (v9)

**Nouveautés :** installation comme vraie application (hors-ligne, mise à jour automatique), **scanner de reçus de cotisation** (photo → effet scan → lecture automatique du montant/date/moyen → validation par le bureau), envoi de reçu par l'adhérent depuis « Mon espace », **QR code sur la carte d'adhérent** + vérification publique + scanner QR (admin), **partage** de photos/vidéos, réception de fichiers partagés depuis d'autres applis, **mode sombre**, **recherche rapide (Ctrl+K)**, tableau de bord enrichi, notifications push (facultatif).

## À faire dans l'ordre

1. **Supabase → SQL Editor → New query** : collez TOUT le fichier `supabase/01-INSTALLER-TOUT.sql` (mis à jour) → **Run**. Il est rejouable sans danger : il ajoute les reçus, le bucket privé `recas-recus`, la vérification de carte et les abonnements push.
2. Déposez/poussez les fichiers du dossier sur GitHub (nouveaux : `recas-modern.js`, dossier `vendor/`, `sw.js` v9, `manifest.json`, `index.html`, `recas-media.js`, `recas-scale.js`, `supabase-config.js`).
3. Ouvrez le site, **actualisez 2 fois** (le service worker se met à jour). Connectez-vous en admin : les onglets **🧾 Reçus scannés** et **🔳 Vérifier une carte** apparaissent.

## Utilisation
- **Admin → Reçus scannés** : « Prendre en photo » ou « Choisir des images » (autant que vous voulez, plusieurs d'un coup). Chaque reçu est lu, puis apparaît dans la liste : vérifiez n° adhérent / montant / moyen → **Valider** (crée la cotisation confirmée, l'adhérent passe « à jour ») ou **Rejeter** (avec motif).
- **Adhérent → Mon espace** : bloc « Envoyer mon reçu » (photo ou galerie). Il suit l'état : En attente / Validé / Rejeté.
- **Carte d'adhérent** (PDF) : le verso porte un QR ; en le scannant on ouvre `?verif=NUMÉRO` (prénom + initiale, pays, à jour ou non — jamais le téléphone).
- **Installer l'application** : Android/Chrome → bouton « Installer » ; iPhone → Safari › Partager › « Sur l'écran d'accueil ». Une fois installée, RECAS apparaît dans le menu « Partager » du téléphone pour recevoir des photos.

## Notifications push (facultatif — non testé en conditions réelles)
1. `npx web-push generate-vapid-keys` → vous obtenez une clé publique et une clé privée.
2. Mettez la **clé publique** dans `supabase-config.js` → `RECAS_VAPID_PUBLIC_KEY`.
3. Supabase → Edge Functions → créez `send-push` avec le contenu de `supabase/functions/send-push/index.ts`, et ajoutez les secrets `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (`mailto:votre@email`). **Ne mettez jamais la clé privée dans le site.**
4. Admin → onglet 🔔 Notifications → envoyer. iPhone : l'application doit d'abord être installée sur l'écran d'accueil.

## Limites à connaître
- La lecture automatique (OCR) se charge depuis internet à la première utilisation et peut se tromper : le bureau **vérifie toujours** avant de valider.
- Images de reçus : 3 Mo max (compressées automatiquement), stockées dans un bucket **privé** (visibles seulement par l'admin).
- Un visiteur peut déposer des fichiers dans `incoming/` : l'admin peut les supprimer (🗑️), et chaque adhérent est limité à 30 reçus en attente.
- Utilisez un mot de passe administrateur fort (12 caractères ou plus) et ne l'écrivez jamais dans ce dépôt, qui est public (Supabase → Authentication → Users).

---

# 🆕 Mise à jour v10 : formulaire de décès, PDF partout, Documents

1. **Supabase → SQL Editor** : collez de nouveau TOUT `supabase/01-INSTALLER-TOUT.sql` → **Run** (rejouable sans danger). Il crée l'archive privée « Documents ».
2. Poussez/déposez les fichiers sur GitHub (**sans écraser `supabase-config.js`** : il contient votre URL et votre clé). Nouveaux fichiers : `recas-docs.js`, `sw.js` (v10), `index.html`, `recas-modern.js`, `supabase/…`.
3. Actualisez le site deux fois.

**Formulaire de déclaration de décès** : page *En cas de décès* → « Remplir le formulaire ». Sections : défunt, décès, déclarant/famille, rapatriement, pièces fournies, décision du bureau. **Signatures** : Président, Secrétaire, Trésorier (noms repris du bureau), 4 autres membres/témoins, déclarant, cachet. On peut signer à l'écran (doigt/souris) ou imprimer et signer à la main. Le PDF vierge est aussi disponible. L'administrateur peut « Archiver dans Documents ».

**PDF partout** : un bouton « 📄 PDF » apparaît au-dessus de chaque tableau/liste (adhérents, cotisations, réunions, rapports, caisse, annonces, événements, bureau, journal, reçus, documents, espace membre, listes publiques…). Adhérents et cotisations : toute la base (jusqu'à 20 000 lignes).

**Admin → 📁 Documents** (archive privée, visible seulement par l'administrateur) : importer des fichiers (tous types, 50 Mo max), **📠 Scanner** (plusieurs pages → un PDF), **🎥 Caméra** (photo et vidéo, enregistrées directement), catégories, recherche, ouvrir/télécharger/partager/renommer/supprimer.

## v11 — Envoi du reçu de la banque

- Nouvelle page publique **« 🧾 Envoyer mon reçu »** : le membre saisit n° d'inscription, nom, prénom, téléphone, montant, date, référence du virement, puis joint le justificatif (photo, **scanner multi-pages → PDF**, ou PDF de la banque).
- Après l'envoi, il reçoit une référence **RC-XXXXXXXX** et peut télécharger son **justificatif d'envoi en PDF**. Il peut suivre l'état avec la référence + son téléphone.
- Côté admin (onglet Reçus) : infos déclarées, miniatures PDF, alerte si le nom déclaré diffère du dossier, recherche par référence RC-.
- **À faire : relancer `supabase/01-INSTALLER-TOUT.sql` dans Supabase → SQL Editor** (nouvelle migration 20261229000000_recas_recu_banque.sql), puis actualiser le site 2 fois.

## v12 — « Mon espace » privé

- Chaque adhérent a un **code personnel** (6 caractères minimum), stocké haché dans Supabase, jamais en clair.
- **1re connexion** : n° d'adhérent + téléphone d'inscription, puis l'adhérent crée son code. Ensuite : n° + code (le téléphone ne donne plus accès à l'espace).
- **5 essais ratés = blocage 15 minutes.**
- L'espace se ferme tout seul après 5 min d'inactivité, quand on quitte la page ou après 2 min d'onglet masqué ; bouton « Me déconnecter ». Rien n'est mémorisé sur l'appareil.
- Code oublié : admin → « 🔳 Vérifier une carte » → « Code personnel d'un adhérent » → Réinitialiser.
- **À faire : relancer `supabase/01-INSTALLER-TOUT.sql`** dans Supabase → SQL Editor (nouvelle migration 20261229000100_recas_espace_prive.sql).

## v20 — Sécurité et structure (30 décembre 2026)

- **À faire : relancer `supabase/01-INSTALLER-TOUT.sql`** (nouvelle migration `20261230000000_recas_securite.sql`), puis **changer le mot de passe administrateur** (Admin → Paramètres).
- Fichiers techniques (`supabase/`, `*.md`) : exclus du site public par `.vercelignore`. En-têtes de sécurité : `vercel.json`.

| Dossier / fichier | Contenu |
|---|---|
| `index.html` | Structure des pages seulement |
| `css/style.css` | Styles |
| `js/app.js` | Cœur du site : pages, formulaires, administration |
| `js/recas-scale.js` | Membres, cotisations, Mon espace, présences |
| `js/recas-media.js` | Médias, caméra, vidéos d'annonces |
| `js/recas-recu.js` | Envoyer mon reçu |
| `js/recas-docs.js` | PDF, formulaire de décès, documents |
| `js/recas-modern.js` | Scanner, QR, thème, recherche, notifications |
| `vendor/` | Bibliothèques (Supabase, jsPDF, QR) hébergées sur le site |
| `supabase-config.js` | Adresse et clé publique Supabase — **ne pas écraser** |
| `supabase/` | SQL : une migration par évolution + installateur complet |
