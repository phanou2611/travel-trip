# Travel & Trip — votre application de carnets de voyage

Une application qui s'installe sur l'écran d'accueil de l'iPhone ou d'Android, qui fonctionne sans connexion et qui synchronise vos carnets entre vos appareils. Le carnet **THAILANDE** est déjà dedans.

Comptez environ 20 minutes pour la mise en place, à faire une seule fois.

---

## Étape 1 — Mettre l'application en ligne (GitHub Pages, gratuit)

1. Créez un compte sur **github.com** (si vous n'en avez pas).
2. En haut à droite, **+ › New repository**.
   - Nom : `travel-trip`
   - Cochez **Public**, puis **Create repository**.
3. Sur la page du dépôt, cliquez sur **uploading an existing file**.
4. Glissez **tout le contenu** du dossier `travel-trip` décompressé : `index.html`, `store.js`, `sw.js`, `seed.json`, `manifest.webmanifest`, `supabase.sql`, `README.md` et le dossier `icons`.
5. Cliquez sur **Commit changes**.
6. Allez dans **Settings › Pages**.
   - Dans « Branch », choisissez **main** et **/ (root)**, puis **Save**.
7. Après une à deux minutes, votre adresse apparaît, du type :
   `https://VOTRE-PSEUDO.github.io/travel-trip/`

> Astuce : dans claude.ai, **Réglages › Connecteurs › GitHub**, reliez votre compte. Je pourrai alors publier moi-même chaque nouvelle version dans ce dépôt.

## Étape 2 — Créer l'espace de synchronisation (Supabase, gratuit)

1. Créez un compte sur **supabase.com**, puis **New project**.
   - Nom : `travel-trip`
   - Choisissez un mot de passe de base de données (gardez-le pour vous) et la région **Europe**.
2. Dans le menu de gauche, ouvrez **SQL Editor**.
   - Collez le contenu du fichier `supabase.sql`, puis cliquez sur **Run**.
   - Le message « Success » doit s'afficher.
3. Dans **Authentication › URL Configuration** :
   - Dans **Site URL**, mettez votre adresse GitHub Pages de l'étape 1.
   - Cliquez sur **Save**.
4. Dans **Project Settings › API** (ou **Data API / API Keys**), notez deux informations :
   - **Project URL**, de la forme `https://xxxx.supabase.co`
   - la clé **anon** (ou **publishable**). Cette clé est faite pour être utilisée dans une application ; vos carnets restent protégés par votre compte.
   - N'utilisez jamais la clé **service_role / secret**.

## Étape 3 — Installer l'application sur le téléphone

**iPhone**
1. Ouvrez l'adresse GitHub Pages dans **Safari**.
2. Touchez le bouton **Partager**, puis **Sur l'écran d'accueil**, puis **Ajouter**.

**Android**
1. Ouvrez l'adresse dans **Chrome**.
2. Ouvrez le menu **⋮**, puis touchez **Installer l'application** (ou **Ajouter à l'écran d'accueil**).

## Étape 4 — Créer votre compte et synchroniser

1. Dans l'application, touchez **Compte**.
2. Collez l'**adresse du projet** et la **clé publique** de l'étape 2, puis touchez **Enregistrer**.
3. Saisissez votre e-mail, un mot de passe de votre choix et votre prénom, puis touchez **Créer mon compte**.
4. Ouvrez le lien de confirmation reçu par e-mail.
5. Revenez dans l'application et touchez **Se connecter**. Le point devient vert : vos carnets sont en ligne.
6. Sur un autre appareil (ordinateur, tablette…), faites les points 1, 2 et 5 avec le même e-mail : vous y retrouvez vos carnets.

Vos modifications sont enregistrées d'abord sur l'appareil, même hors connexion. Elles sont envoyées dès que le réseau revient, et les autres appareils les reçoivent en moins d'une minute.

Une fois connecté, votre prénom s'affiche en haut à droite avec un rond : **vert** = en ligne et connecté à votre compte ; **orange** = connecté mais hors ligne (les changements partiront au retour du réseau) ; **gris** = personne n'est connecté sur cet appareil. Le prénom se modifie dans **Compte › Nom affiché**.

## Étape 5 — Partager vos carnets avec vos proches (groupe de voyage)

Chacun a son propre compte (son e-mail et son mot de passe), et tout le monde voit et complète les mêmes carnets.

**Vous (une seule fois)**
1. Dans l'application : **Compte › Groupe de voyage**, donnez un nom (ex. « Thaïlande 2027 »), puis **Créer un groupe**. Vos carnets y sont copiés.
2. Pour que vos proches n'aient rien à saisir : **Compte › Sauvegarde et réglages › Fichier config.json pour vos proches**. Déposez ce fichier `config.json` dans le dossier `travel-trip` sur GitHub (Add file › Upload files › Commit changes).
3. Touchez **Inviter…** : un message avec le lien de l'application et le **code d'invitation** part par SMS, WhatsApp ou e-mail.

**Vos proches**
1. Ils ouvrent le lien et installent l'application.
2. **Compte** : ils remplissent leur e-mail, un mot de passe, leur prénom et le **code d'invitation**, puis **Créer mon compte**.
3. Ils ouvrent le lien de confirmation reçu par e-mail, reviennent dans l'application et touchent **Se connecter** : ils rejoignent le groupe automatiquement.

**Bon à savoir**
- Les changements arrivent chez les autres en moins d'une minute (ou tout de suite avec « Synchroniser maintenant »).
- Si deux personnes modifient le même carnet au même moment, c'est la dernière modification enregistrée qui est gardée.
- Vous seul (le créateur) pouvez retirer un membre, changer le code d'invitation ou supprimer le groupe. Un nouveau code n'exclut personne : il empêche seulement de nouvelles personnes d'entrer avec l'ancien.
- Les réglages d'affichage (style, couleurs) restent propres à chaque téléphone.

## Depuis un ordinateur (navigateur internet)

L'application est aussi un site : ouvrez son adresse GitHub Pages dans Chrome, Safari, Edge ou Firefox. Touchez **Compte**, puis **Se connecter** avec le même e-mail et le même mot de passe que sur le téléphone : vos carnets et votre groupe de voyage apparaissent tout seuls, avec les mêmes possibilités.
Sur un ordinateur partagé, pensez à **Se déconnecter** en partant.

## Détente
Le bouton **🌴 Détente** (en haut à droite) propose 5 grilles de mots croisés, 3 grilles de mots fléchés, 5 quiz de 15 questions, un petit dictionnaire français → thaï (écriture thaïe, prononciation, affichage en grand, écoute), des anecdotes pratiques et des liens utiles. Tout fonctionne sans internet, pratique dans l'avion.

## Qui a modifié un carnet ?
En bas de chaque carnet : « Dernière modification par … , le … à … ».
Le bouton **Vérifier les mises à jour** (dans Compte) force la recherche d'une nouvelle version.

## Qui peut créer ou supprimer un carnet ?
Dans un groupe de voyage, seul le créateur du groupe peut créer un carnet ou le mettre à la corbeille. Les autres membres consultent et complètent les carnets existants.
Supprimer un carnet (onglet Infos) le met d'abord à la **corbeille**, en bas de la page d'accueil. De là, on peut le **restaurer**, ou le **supprimer définitivement** après une confirmation.

## Destinations (pays) et accès
La page d'accueil range les carnets par **destination** (🇹🇭 Thaïlande, 🇯🇵 Japon…). Le créateur du groupe crée les destinations (« + Nouvelle destination ») et les carnets à l'intérieur ; un carnet se change de destination dans son onglet Infos.
Chaque **invitation** (Compte › Invitations) ouvre seulement les destinations choisies : tous les carnets du pays ou certains seulement, avec ou sans son espace Détente. Le bouton **🔑 Accès** à côté d'un membre modifie ses accès à tout moment.
Le **🌴 Détente** est classé par pays : chacun voit les espaces des pays qui lui sont ouverts.

## Les mises à jour

- Chaque nouvelle version arrive par le dépôt GitHub : soit je la publie moi-même (si GitHub est relié à Claude), soit vous remplacez les fichiers par ceux que je vous envoie.
- À la prochaine ouverture, l'application affiche **« Nouvelle version disponible › Mettre à jour »**.
- Vos carnets ne sont jamais effacés par une mise à jour.

## Sauvegarde

Dans **Compte › Sauvegarde et réglages** :
- **Exporter mes carnets** crée un fichier de sauvegarde ;
- **Importer une sauvegarde** le recharge.

## Bon à savoir

- Mot de passe oublié : dans Supabase, **Authentication › Users**, puis menu **…** de votre compte, **Send password recovery**.
- La version dans Claude reste utilisable, mais ses données sont séparées : à partir de maintenant, utilisez de préférence cette application-ci.
