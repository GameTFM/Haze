/* ==========================================================================
   Haze web app shortcuts — extra tiles for the Apps page
   --------------------------------------------------------------------------
   Each entry opens through the Haze proxy via window.hazeBrowser.openUrl, the
   same way as the built-in web apps. Edit this list to add or remove tiles.

   Left out on purpose:
     - apps with broken or missing links (WhatsApp, Snapchat, Instagram,
       Proton Mail, Spotify, ChatGPT);
     - apps Haze already ships (YouTube, Discord, Twitch, Wikipedia, GitHub);
     - duplicate Discord login entries;
     - piracy sites (FMovies, HD Today, Flix HQ, Movie Web), cheat pages and
       AI-detector spam.
   ========================================================================== */

window.HAZE_WEB_APPS = [
  { id: "amazon", name: "Amazon", glyph: "a", kind: "web", url: "https://amazon.com/", tone: "amber", desc: "Shop the Amazon store through the Haze proxy." },
  { id: "steam", name: "Steam", glyph: "♨", kind: "web", url: "https://store.steampowered.com/", tone: "blue", desc: "Browse the Steam store. Use GeForce NOW to play." },
  { id: "geforce-now", name: "GeForce NOW", glyph: "GF", kind: "web", url: "https://play.geforcenow.com", tone: "green", desc: "Stream PC games from NVIDIA's cloud gaming service." },
  { id: "luna", name: "Amazon Luna", glyph: "☾", kind: "web", url: "https://luna.amazon.com/", tone: "violet", desc: "Amazon's cloud gaming service, opened in a proxied tab." },
  { id: "nowgg", name: "Now.GG", glyph: "N", kind: "web", url: "https://now.gg", tone: "cyan", desc: "Play mobile games in the cloud, no download needed." },
  { id: "nowgg-me", name: "Now.GG (NowGG.me)", glyph: "N", kind: "web", url: "https://nowgg.me", tone: "cyan", desc: "A second Now.GG address." },
  { id: "guilded", name: "Guilded", glyph: "G", kind: "web", url: "https://www.guilded.gg/", tone: "violet", desc: "Chat and communities for gaming groups." },
  { id: "messenger", name: "Messenger", glyph: "M", kind: "web", url: "https://messenger.com/", tone: "blue", desc: "Message friends from the web." },
  { id: "telegram", name: "Telegram", glyph: "✈", kind: "web", url: "https://web.telegram.org/", tone: "cyan", desc: "Telegram chats in a proxied browser tab." },
  { id: "twitter", name: "Twitter (X)", glyph: "𝕏", kind: "web", url: "https://twitter.com", tone: "slate", desc: "The X social feed, opened through Haze." },
  { id: "tiktok", name: "TikTok", glyph: "♪", kind: "web", url: "https://tiktok.com", tone: "slate", desc: "Short videos, opened in a proxied tab." },
  { id: "tumblr", name: "Tumblr", glyph: "t", kind: "web", url: "https://tumblr.com/", tone: "blue", desc: "Blogs, art and fandoms." },
  { id: "pinterest", name: "Pinterest", glyph: "P", kind: "web", url: "https://pinterest.com", tone: "rose", desc: "Boards and ideas in a proxied tab." },
  { id: "wattpad", name: "Wattpad", glyph: "W", kind: "web", url: "https://www.wattpad.com/", tone: "amber", desc: "Read and share stories online." },
  { id: "spacehey", name: "SpaceHey", glyph: "SH", kind: "web", url: "https://www.spacehey.com", tone: "cyan", desc: "A retro social network." },
  { id: "scratch", name: "Scratch", glyph: "Sc", kind: "web", url: "https://scratch.mit.edu", tone: "amber", desc: "Make and share block-coded projects." },
  { id: "chess", name: "Chess.com", glyph: "♞", kind: "web", url: "https://www.chess.com/", tone: "slate", desc: "Play chess online with friends or bots." },
  { id: "coolmath", name: "Cool Math Games", glyph: "×÷", kind: "web", url: "https://www.coolmathgames.com/", tone: "blue", desc: "Puzzle and brain games for every age." },
  { id: "poki", name: "Poki", glyph: "Pk", kind: "web", url: "https://poki.com", tone: "violet", desc: "Free browser games for every age." },
  { id: "y8", name: "Y8 Games", glyph: "Y8", kind: "web", url: "https://y8.com/", tone: "amber", desc: "A big catalog of free browser games." },
  { id: "gidd", name: "Gidd.io Games", glyph: "Gi", kind: "web", url: "https://gidd.io", tone: "rose", desc: "Quick party games to play with friends." },
  { id: "newgrounds", name: "Newgrounds", glyph: "NG", kind: "web", url: "https://www.newgrounds.com", tone: "amber", desc: "Games, animation and art from the community." },
  { id: "gba", name: "GBA Games", glyph: "GB", kind: "web", url: "https://gba.js.org/", tone: "slate", desc: "Game Boy Advance games in the browser." },
  { id: "buzzfeed", name: "BuzzFeed Quizzes", glyph: "Q", kind: "web", url: "https://www.buzzfeed.com/quizzes", tone: "rose", desc: "Quizzes and pop-culture lists." },
  { id: "espn", name: "ESPN", glyph: "ES", kind: "web", url: "https://www.espn.com/watch/", tone: "rose", desc: "Sports news and ESPN Watch." },
  { id: "mlb", name: "MLB", glyph: "⚾", kind: "web", url: "https://mlb.com", tone: "rose", desc: "Baseball scores, news and schedules." },
  { id: "nfl", name: "NFL", glyph: "NF", kind: "web", url: "https://nfl.com", tone: "slate", desc: "Football news, scores and video." },
  { id: "nba", name: "NBA", glyph: "NB", kind: "web", url: "https://nba.com", tone: "amber", desc: "Basketball scores, news and highlights." },
  { id: "premier-league", name: "Premier League", glyph: "PL", kind: "web", url: "https://premierleague.com", tone: "violet", desc: "Fixtures, tables and news." },
  { id: "goal", name: "GOAL", glyph: "⚽", kind: "web", url: "https://goal.com", tone: "green", desc: "Football news from around the world." },
  { id: "fifa", name: "FIFA Rosters", glyph: "F", kind: "web", url: "https://fifarosters.com/", tone: "green", desc: "FIFA squad and player ratings data." },
  { id: "hbomax", name: "HBO Max", glyph: "HB", kind: "web", url: "https://www.hbomax.com/", tone: "violet", desc: "Films and series on HBO Max." },
  { id: "paramount-plus", name: "Paramount Plus", glyph: "P+", kind: "web", url: "https://paramountplus.com", tone: "blue", desc: "Films, shows and live sports on Paramount+." },
  { id: "soundcloud", name: "SoundCloud", glyph: "☁", kind: "web", url: "https://soundcloud.com", tone: "amber", desc: "Tracks and mixes from artists everywhere." },
  { id: "canva", name: "Canva", glyph: "C", kind: "web", url: "https://canva.com", tone: "cyan", desc: "Design posters, slides and social posts." },
  { id: "pixlr", name: "Pixlr", glyph: "Px", kind: "web", url: "https://pixlr.com/", tone: "cyan", desc: "Edit photos in the browser." },
  { id: "trello", name: "Trello", glyph: "T", kind: "web", url: "https://trello.com", tone: "blue", desc: "Boards and cards for planning work." },
  { id: "vs-code", name: "VS Code", glyph: "VS", kind: "web", url: "https://vscode.dev", tone: "blue", desc: "The web build of Visual Studio Code." },
  { id: "vercel", name: "Vercel", glyph: "▲", kind: "web", url: "https://vercel.com", tone: "slate", desc: "Deploy and manage web projects." },
  { id: "w3schools", name: "W3Schools", glyph: "W3", kind: "web", url: "https://www.w3schools.com", tone: "green", desc: "Tutorials and references for web code." },
  { id: "google", name: "Google", glyph: "G", kind: "web", url: "https://google.com", tone: "blue", desc: "Search the web and open Google services." },
  { id: "gemini", name: "Google Gemini", glyph: "✦", kind: "web", url: "https://gemini.google.com", tone: "blue", desc: "Google's AI assistant in a proxied tab." },
  { id: "gmail", name: "Gmail", glyph: "✉", kind: "web", url: "https://mail.google.com/", tone: "rose", desc: "Open Google Mail in a proxied tab." },
  { id: "outlook", name: "Outlook", glyph: "O", kind: "web", url: "https://outlook.live.com/", tone: "blue", desc: "Microsoft mail and calendar on the web." },
];
