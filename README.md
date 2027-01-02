# Cinema Night

Movie watchlist for the phone: search, details, trailers, watched and ratings, streaming in Israel, suggestions.

## Use it
1. Open the site in Chrome on your phone and choose "Add to Home screen".
2. Search and add movies. No key or account is needed.

Your data (and your own TMDB key, if you add one) stays in the browser. Never commit a key. Export a backup from Settings now and then.

## Publishing
GitHub Pages, deployed from the `main` branch root. The Android APK is built only by hand (see `android-app/README.md`), never on a push.

## Versions
New feature = minor bump, fix or small tweak = patch bump.

- 0.19.1 (patch): Material icons, fixed top bar, swipe to open the menu, Help moved into the menu, Help sections as a tab row.
- 0.20.0 (minor): month calendar for picking reminder, movie night and watched dates.
- 0.21.0 (minor): Pick for tonight, your streaming services to pick and filter by, your rating as a coloured badge.
- 0.22.0 (minor): movie night lineup with several movies, breaks and end time; what to bring as a tick list.
- 0.23.0 (minor): pick your streaming services on first start, from all in your country, and a notice when a movie on your list arrives on one of yours.
- 0.23.1 (patch): streaming country and services have their own page in the menu.
- 0.24.0 (minor): tap a streaming service on a movie to look for it there; filters behind one button; search your list by actor, director, genre or plot.
- 0.25.0 (minor): movie nights have an events list and a Create button, an address search with Waze and Google Maps, a summary at the top, and people the host adds by name.
- 0.26.0 (minor): Pick for tonight folds away; search and filter suggestions by genre, actor, streaming, rent or your list.
- 0.27.0 (minor): pick the place of a movie night on a map.
- 0.27.1 (patch): long movie titles and addresses wrap inside their buttons.
- 0.28.0 (minor): open a movie from a movie night to read about it and watch the trailer; Pick is now called Final choice.
- 0.29.0 (minor): start a movie night from movies selected on your list; nights where only the host chooses the movies.
- 0.30.0 (minor): help updated in English and Hebrew.
- 0.30.1 (patch): streaming buttons are on the Nights event card, for the final choice only.
- 0.31.0 (minor): offers to install the app on the first visit, and from the menu while it is not installed.
- 0.32.0 (minor): feedback with type, status and replies; managed on the admin page, optionally announced on Telegram.
- 0.32.1 (patch): bigger version button at the bottom of the menu, with a countdown for the owner shortcut.
- 0.33.0 (minor): redesigned admin page with tabs for Problems, Ideas, Questions, Closed and Usage.
- 0.34.0 (minor): write back under a reply or reopen a closed request; usage filtered by day and user; Block asks before blocking.
- 0.35.0 (minor): a picture with feedback, shrunk on the phone; phone, system and browser on problem reports.
- 0.36.0 (minor): the server backup also moves movie nights, feedback requests, name, language and device code.
- 0.37.0 (minor): swipe left or right to move between the main tabs.
- 0.37.1 (patch): no more jump of the bottom bar when swiping to the next tab.
- 0.38.0 (minor): open the full movie page from the quick popup; details button when suggesting a movie and in lists from friends.
- 0.39.0 (minor): usage page has labelled columns that sort on tap, a network filter, and blocking of single devices.
- 0.40.0 (minor): daily lookups graph and spreadsheet download on the usage page.
- 0.41.0 (minor): users can remove their requests; the owner keeps a copy until deleting it.
- 0.41.1 (patch): Pick for tonight matches only the genres shown on the movie card.
- 0.42.0 (minor): Pick for tonight can also pick movies that are not on your list.
- 0.43.0 (minor): the tonight pick shows how well it matches your ratings; outside picks follow your taste.
- 0.44.0 (minor): admin Stats tab with a date calendar, grouping, bar, line and pie charts, and two spreadsheet downloads.
- 0.44.1 (patch): the Stats tab also shows the number of networks.
- 0.45.0 (minor): pick several genres (any or all of them) in My movies, search, For you and Pick for tonight.
- 0.46.0 (minor): filter by rating; My movies and TMDB search share text, genres and rating.
- 0.19.0 (minor): settings in a slide-in drawer; Android app (see android-app/) with reminder notifications.
- 0.18.0 (minor): browse TMDB by genre, year or decade; more results.
- 0.17.0 (minor): search and add movies without a TMDB key, including Hebrew.
- 0.16.0 (minor): movie nights with invite link, suggestions, votes, bring list and chat.
- 0.15.0 (minor): hidden admin button (tap the version 7 times).
- 0.14.0 (minor): country picker, set automatically from the connection.
- 0.13.3 (patch): the shared app link is the plain address; new visitors start with an empty list.
- 0.13.2 (patch): shared app links show the Cinema Night name and icon in chats.
- 0.13.1 (patch): fixed opening a shared link erasing your own list. An empty list no longer overwrites a server backup.
- 0.13.0 (minor): Hebrew with right-to-left layout, Help page. Server: paste the new worker.js for Hebrew movie text without a key.
- 0.12.0 (minor): lists, multi-select, sharing several movies.
- 0.11.0 (minor): share the app; friends start with an empty list.
- 0.10.0 (minor): encrypted server backup with a recovery code.
- 0.9.1 (patch): TMDB logo in Settings and About.
- 0.9.0 (minor): About, terms and privacy page; saved movie data refreshes after 5 months; server limits and usage page. Use without a key is built but off.
- 0.8.0 (minor): sharing server switched on (short links, previews, full details without a key).
- 0.7.2 (patch): new app icon.
- 0.7.1 (patch): "Added" opens the movie; the page no longer scrolls behind a popup.
- 0.7.0 (minor): support for the sharing server in `server/` (off until its address is set).
- 0.6.3 (patch): search results already in your list open the movie.
- 0.6.2 (patch): marking watched fills today's date; tap the Watched line to change it.
- 0.6.1 (patch): movie header appears gradually while scrolling.
- 0.6.0 (minor): quick view for movies not yet added, calendar reminders, watched tag and thumbnail in the movie header; fixed search text being cleared by the TMDB toggle.
- 0.5.0 (minor): category filter, slimmer main screen, fixed movie header, compact actions, delete confirmation, aligned controls.
- 0.4.0 (minor): share a movie by link; friends can view and save it without a key.
- 0.3.0 (minor): guided key setup with paste and key check, request for persistent storage.
- 0.2.0 (minor): web hosting, app icon, full-screen launch.
- 0.1.0: first release.

Movie data and images from TMDB. This product uses the TMDB API but is not endorsed or certified by TMDB. Streaming data from JustWatch.
