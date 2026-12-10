/* ==========================================================================
   OpenFlix picks — the curated public-domain shelf
   --------------------------------------------------------------------------
   The selection, synopses, genres and order come from OpenFlix
   (https://github.com/AhmedMuraat/OpenFlix, MIT), which keeps a small,
   licence-recorded catalogue of open films instead of scraping.

   `license` is the declaration on the Internet Archive upload itself, not a
   guess:
     ccpd  Creative Commons Public Domain
     pdm   Public Domain Mark 1.0
     none  the upload declares nothing (the film is still widely listed as
           public domain, but the item makes no claim)
   The archive ids are the one field that can rot. OpenFlix's own seed names a
   few ids the archive no longer serves, so each playable copy is pinned here.
   `fileHint` pins one file when an item holds several films (a serial's
   chapters); every other item plays the best encode of its longest cut.
   ========================================================================== */

window.HAZE_OPENFLIX = [
  {
    id: "Night.Of.The.Living.Dead_1080p",
    title: "Night of the Living Dead",
    year: 1968,
    kind: "Film",
    genre: "Horror",
    views: 9421,
    synopsis: "Seven strangers fight to survive a terrifying night in a rural farmhouse.",
    license: "ccpd",
    licenseUrl: "http://creativecommons.org/licenses/publicdomain/",
    /* the older catalogue copy, whose item page plays a 10 second DVD menu */
    legacyIds: ["night_of_the_living_dead_dvd"],
  },
  {
    id: "his_girl_friday",
    title: "His Girl Friday",
    year: 1940,
    kind: "Film",
    genre: "Comedy",
    views: 8110,
    synopsis: "A newspaper editor uses every trick he knows to keep his ace reporter, and former wife, from remarrying.",
    license: "ccpd",
    licenseUrl: "http://creativecommons.org/licenses/publicdomain/",
  },
  {
    id: "TheGeneral1926",
    title: "The General",
    year: 1926,
    kind: "Film",
    genre: "Comedy",
    views: 7032,
    synopsis: "A railway engineer pursues a stolen locomotive through enemy territory.",
    license: "pdm",
    licenseUrl: "http://creativecommons.org/publicdomain/mark/1.0/",
  },
  {
    id: "sherlockjr1924_201909",
    title: "Sherlock Jr.",
    year: 1924,
    kind: "Film",
    genre: "Comedy",
    views: 6604,
    synopsis: "A projectionist dreams himself into the detective story unfolding on screen.",
    license: "pdm",
    licenseUrl: "http://creativecommons.org/publicdomain/mark/1.0/",
  },
  {
    id: "charade-1963-cary-grant-audrey-hepburn-comedy-mystery-romance-thriller-full-movie",
    title: "Charade",
    year: 1963,
    kind: "Film",
    genre: "Mystery",
    views: 6129,
    synopsis: "A woman in Paris is pursued by several men who want the fortune her murdered husband stole.",
    license: "pdm",
    licenseUrl: "https://creativecommons.org/publicdomain/mark/1.0/",
  },
  {
    id: "ThePhantomPlanet",
    title: "The Phantom Planet",
    year: 1961,
    kind: "Film",
    genre: "Science Fiction",
    views: 5810,
    synopsis: "An astronaut is miniaturized on a mysterious asteroid and pulled into a hidden civilization.",
    license: "ccpd",
    licenseUrl: "http://creativecommons.org/licenses/publicdomain/",
  },
  {
    id: "flashgordonspacesoldiers01theplanetofperil",
    title: "Flash Gordon: Space Soldiers",
    year: 1936,
    kind: "Serial",
    genre: "Adventure",
    views: 4730,
    synopsis: "Flash Gordon and his allies battle to save Earth in a classic serial adventure. This is chapter one, The Planet of Peril.",
    license: "none",
    licenseUrl: "",
    /* the item holds all twelve chapters; pin the one this pick names */
    fileHint: "01 - The Planet of Peril",
  },
  {
    id: "TheLostWorld1925",
    title: "The Lost World",
    year: 1925,
    kind: "Film",
    genre: "Adventure",
    views: 3920,
    synopsis: "Explorers discover a plateau where prehistoric creatures still roam.",
    license: "pdm",
    licenseUrl: "https://creativecommons.org/publicdomain/mark/1.0/",
  },
];
