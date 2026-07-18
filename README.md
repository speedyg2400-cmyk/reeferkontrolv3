## Version 1.1 – rettet brugeroprettelse

Denne version bruger ikke native form-submit i brugeradministrationen og fjerner gamle service-worker-caches.

# ReeferKontrol

Mobil- og computerapp til dokumentation af reefere/kølecontainere.

## Funktioner

- Én sag pr. containernummer
- Automatisk og obligatorisk GPS
- Kamera til containerfoto og temperaturdisplay
- OCR-forsøg på containernummer
- Status `Udleveret` med dato og klokkeslæt
- Arkiv, søgning og kundevenlig print/PDF
- Medarbejder-, kontor- og adminroller
- Admin opretter og deaktiverer brugere
- Data og billeder gemmes på Render Persistent Disk

## Udgiv via GitHub og Render

1. Opret et nyt privat GitHub-repository.
2. Upload alle filer fra denne mappe til repositoryets rod.
3. I Render vælger du **New > Blueprint** og forbinder repositoryet.
4. Render finder `render.yaml` automatisk.
5. Opret Blueprinten og vent på deploy. Du skal ikke udfylde nogen adgangskode under opsætningen.
6. Åbn den tildelte HTTPS-adresse og tillad kamera og placering på telefonen.

Blueprinten bruger en betalt Starter-webservice og en 5 GB persistent disk. En persistent disk er nødvendig for at beholde JSON-database og billeder efter genstart og deploy.

## Første admin-login

- Brugernavn: `admin`
- Adgangskode: `cc123`

Ved første login bliver admin tvunget til at vælge en ny kode.

## Lokal test

```bash
npm install
npm start
```

Åbn derefter `http://localhost:3000`.

## Vigtigt før rigtig drift

Tag jævnlige backups af Render-disken. Fem års opbevaring kræver en praktisk backup- og databeskyttelsespolitik. Denne version er en driftsklar pilot, men bør sikkerhedsgennemgås før behandling af store mængder forretningskritisk dokumentation.

## Sikkerhed

Koden `cc123` er kun en førstegangskode. Appen kræver, at administratoren vælger en ny adgangskode efter første login. Del ikke førstegangskoden offentligt, og gør GitHub-repositoryet privat.

## Rettelser i denne version
- Appnavn ændret til ReeferKontrol.
- Manuel indtastning af containernummer genindlæser ikke længere skærmen for hvert tastetryk, så mobiltastaturet bliver åbent.
- OCR er forbedret med billedopskalering, kontrastbehandling og tegnkorrektion.
- Feltet "Unikke containere" er erstattet af "Udleveret denne måned". Tallet beregnes fra udleveringsdatoen og starter derfor automatisk forfra den 1. i hver måned.

## Opdatering v4
- Rettet brugeroprettelse på telefon, så formularen ikke hopper tilbage til startskærmen under indtastning.
- Tilføjet **Min profil** til alle roller. Her kan navn, telefonnummer og adgangskode ændres.
- Kontorbrugere kan slette sager permanent. Tilhørende billedfiler slettes også, og sletningen registreres i systemloggen.
- Midlertidige og nye adgangskoder skal være mindst 6 tegn.

## PDF og e-mail

- **Gem som PDF** henter nu en rigtig PDF-fil direkte til telefon eller computer. Den åbner ikke længere udskriftsvinduet.
- **Send PDF** bruger telefonens normale delingsmenu, når enheden understøtter deling af filer.
- På computer kan kontor/admin sende PDF direkte fra ReeferKontrol, når SMTP-felterne i Render er udfyldt: `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` og `MAIL_FROM`.
- Uden SMTP bliver PDF stadig downloadet normalt og kan vedhæftes manuelt.

## Forbedret containernummer-aflæsning

OCR behandler nu billedet i flere kontrastvarianter, prøver flere læsetilstande og prioriterer numre med et gyldigt ISO 6346-kontrolciffer. Brugeren bør stadig kontrollere nummeret på skærmen før sagen gemmes, især ved snavs, skygger eller skæve billeder.
