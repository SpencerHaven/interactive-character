# Interactive Character

Talk with people from history, face to face. Each one is a 3D figure standing in their own time and place, and answers in their own manner, by voice, in a speech bubble, or both. Speak into the microphone or type. If you start talking, they stop and listen.

Thomas Aquinas is there from the start, in his cell at Saint-Jacques in Paris in 1271. Name anyone else and the app researches them on the web and builds a likeness, a place and a voice for them.

![Thomas Aquinas in the app](docs/aquinas.jpg)

## Set it up

You need [Node.js](https://nodejs.org) 20.12 or newer, and two keys:

- **Claude** writes the replies and prepares new characters. Get a key at [platform.claude.com](https://platform.claude.com).
- **ElevenLabs** gives the voices and accents, and writes down what you say. Get a key in your [ElevenLabs settings](https://elevenlabs.io/app/settings/api-keys). If you limit what the key may do, allow text to speech, speech to text, voices (read and write), voice generation, and reading your user details (that is how the app sees your plan). Without this key the characters use your browser's own voice, which has no accent, and the microphone works only in Chrome, Edge and Safari.

Then:

```bash
npm install
```

```bash
cp .env.example .env
```

Put the two keys in `.env`, and start the app:

```bash
npm start
```

Open http://localhost:5173. Chrome or Edge work best.

You can also sign in to Claude without a key in the file:

```bash
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
```

Both services charge for use. A reply costs a small amount for each; making a new character costs more, because it reads several web pages. The first conversation with a character also makes their voice, which takes up one of the voice slots of your ElevenLabs plan. The free plan holds 3 saved voices, Starter 10, Creator 30 and Pro 160. Settings shows how much of your plan is used.

The **free ElevenLabs plan** does not let an app make voices, so characters start with a ready-made voice and the wrong accent. You can make up to three yourself on the ElevenLabs site: click the character's name in the app, press **Try other voices** to see the description of their voice, use it in Voice Design, and save the voice under the character's name. They use it the next time you go in. On a paid plan the app makes the voices itself, also for characters who began with a ready-made one.

## Using it

- **Talk**: press the microphone once and speak whenever you like. It keeps listening until you press it again. Headphones help, because then the app cannot hear the character through your speakers.
- **Type**: write and press Enter, also while they are speaking.
- **Interrupt**: start talking, send a message, or press Escape. They remember only as much of their own reply as you heard.
- **Voice and speech bubble**: the two buttons at the top right switch each on or off. One always stays on.
- **Change a voice**: click the character's name, then **Try other voices**. Edit the description or the accent if you like, listen to a few, and pick one. You can also switch to a ready-made voice, and back.
- **New characters**: the empty frame in the gallery, or Settings. It takes a few minutes. Living people are turned down.
- **Look around**: drag to turn, scroll to come closer, double-click to go back.

Click a character's name to read what is known of their looks and what is guesswork. The replies are written by an AI and can be wrong, so check anything that matters.

## How it works

| Folder | What is there |
| --- | --- |
| `server/` | The API: conversation (`chat.ts`), new characters (`create.ts`), voices and listening (`eleven.ts`), files (`store.ts`). Keys never leave it. |
| `src/human/` | Builds a person from a description: body, face, hair, beard, clothes, hats, and how they move |
| `src/world/` | Builds the place: rooms, windows, light, sky, furniture and objects |
| `src/talk/` | The conversation in the browser: hearing, speaking, mouth movement, interruptions |
| `src/ui/` | The gallery, the conversation screen and settings |
| `shared/spec.ts` | What a character consists of |
| `seeds/` | The characters that come with the app |

Characters and conversations are stored as files in `data/`, on your computer. The words are sent to Claude and ElevenLabs, and when you use the microphone with ElevenLabs, so is the sound of each thing you say.

Settings in `.env` beyond the keys are listed in `.env.example`. The app asks Claude to use a second model if the first declines to answer (`fallbacks` in `server/chat.ts` and `server/create.ts`).

### Working on it

```bash
npm run dev
```

```bash
npm test
```

`tools/e2e.mjs` plays through the whole app in a browser with stand-ins for Claude and ElevenLabs. `tools/shot.mjs` renders one character or scene to a picture. Both need Playwright.

### Putting it on a website later

The app listens only on this computer, and has no accounts: whoever can open it can spend on your keys and read every conversation. Before it goes on a public site it needs a sign-in and a limit on use, and `store.ts` should be replaced with a database. A private site behind an existing login needs only `HOST=0.0.0.0`, `ALLOWED_HOSTS=your.site.name` and https, which the microphone requires.

## Credits

See [CREDITS.md](CREDITS.md).
