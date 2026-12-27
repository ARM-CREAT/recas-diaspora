-- À exécuter UNE SEULE FOIS, APRÈS avoir créé l'utilisateur dans Authentication → Users
-- (e-mail : admin1@recas.app — mot de passe : celui que vous choisissez — cocher « Auto Confirm User »).
-- Ce rôle est stocké dans app_metadata (non modifiable par l'utilisateur lui-même).
select public.recas_make_admin('admin1@recas.app');
