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

Sur le site, on se connecte avec l'identifiant `admin1` (le site ajoute `@recas.app`) et ce mot de passe. L'ancien « recas123 » n'existe plus.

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
