# Australia trip journal

A daily trip journal that installs to a phone's home screen: a few photos, where we were, one highlight, the best bite,
the funniest moment, a random question and a score out of five. Two phones see the same journal through Firebase.

Plain HTML, CSS and JavaScript, no build step. It uses the same Firebase project as Sloth-fitness
(`training-log-eed5f`), so the same email and password work in both.

- `app.js`: everything: sign-in, the day editor, photo uploads and the feed
- `firestore-journal.rules`: a block to add to the project's existing Firestore rules, with the real emails in place of the examples; never commit those
- `storage.rules`: the Storage rules, same emails
- `art/`: the stamp drawings, original artwork for this app; each day gets the next one, and the Tasmania days have their own set (`STAMPS` in `app.js`)
- `fonts/`: Righteous for headings (a free stand-in for Vole), Castoro Titling for the lettering on the stamps and Outfit for the rest, all under the Open Font License
- `vendor/`: the Firebase library, 13.5.1 (app, auth, firestore). Photos go up through Storage's REST endpoint, so there's no storage library.

Firestore: `journalMeta/trip` holds the start date and length; `journalDays/{YYYY-MM-DD}` holds one day.
Storage: `journal/{date}/{id}.jpg` is the original photo, `{id}-p.jpg` a 1200px copy the feed shows.

- `sw.js`: keeps the app and the feed's photos on the phone. To release a change, bump the `?v=` numbers in `index.html` and `app.js`, or phones keep the old version

Text saves without signal and syncs later. Photos need signal.

Run it locally with `python3 -m http.server`, then open http://localhost:8000.
