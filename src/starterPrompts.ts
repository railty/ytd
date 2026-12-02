export type StarterPrompt =
  | {
      /** Text shown on the card */
      label: string;
      /** Pre-fills the chat input without sending */
      fill: string;
    }
  | {
      /** Text shown on the card */
      label: string;
      /** Immediately sends this prompt when clicked */
      prompt: string;
    };

const DEMO_YOUTUBE_URL = "https://www.youtube.com/watch?v=M_BZP5GPgb0";

export const STARTER_PROMPTS: StarterPrompt[] = [
  {
    label: "Paste a YouTube link and see what happens",
    fill: DEMO_YOUTUBE_URL,
  },
  {
    label: "Download subtitles (SRT) and summarize a video",
    prompt: `Download the subtitles and summarize this video: ${DEMO_YOUTUBE_URL}`,
  },
  {
    label: "Extract MP3 audio with cover art from a video",
    prompt: `Extract MP3 audio with metadata and thumbnail from ${DEMO_YOUTUBE_URL}`,
  },
  {
    label: "List media files in my workspace",
    prompt: "List the media files in my workspace and show their meta data.",
  },
];
