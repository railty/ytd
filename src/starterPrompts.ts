export type StarterPrompt =
  | {
      /** Text shown on the card */
      label: string;
      /** Optional short hint shown below the label */
      hint?: string;
      /** Pre-fills the chat input without sending */
      fill: string;
    }
  | {
      /** Text shown on the card */
      label: string;
      /** Optional short hint shown below the label */
      hint?: string;
      /** Immediately sends this prompt when clicked */
      prompt: string;
    };

export type StarterPromptGroupId = "ytdlp" | "ffmpeg" | "voxcpm" | "dubbing";

export interface StarterPromptGroup {
  id: StarterPromptGroupId;
  title: string;
  subtitle: string;
  defaultOpen: boolean;
  prompts: StarterPrompt[];
}

const DEMO_YOUTUBE_URL = "https://www.youtube.com/watch?v=M_BZP5GPgb0";

export const STARTER_PROMPT_GROUPS: StarterPromptGroup[] = [
  {
    id: "ytdlp",
    title: "Download (yt-dlp)",
    subtitle: "Videos, audio tracks, and subtitles from URLs",
    defaultOpen: true,
    prompts: [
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
        label: "Download 1080p MP4 from a link",
        fill: `Download the best 1080p MP4 video from ${DEMO_YOUTUBE_URL}`,
      },
    ],
  },
  {
    id: "ffmpeg",
    title: "Edit & Convert (ffmpeg)",
    subtitle: "Inspect, trim, compress, extract clips, and mux media",
    defaultOpen: false,
    prompts: [
      {
        label: "List media files in my workspace & metadata",
        prompt: "List the media files in my workspace and show their metadata.",
      },
      {
        label: "Trim a clip between timestamps",
        hint: "Edit filename & timestamps before sending",
        fill: "Trim 'video.mp4' from 00:01:00 to 00:02:00 and save as 'clip.mp4'.",
      },
      {
        label: "Compress or convert a video to MP4",
        hint: "Edit filename before sending",
        fill: "Convert 'input.mkv' to a universally compatible 1080p H.264 MP4 named 'output.mp4'.",
      },
      {
        label: "Extract a clean 12 s voice clip from a video",
        hint: "Great for voice cloning references",
        fill: "Extract a 12-second mono 48kHz WAV voice clip from 'video.mp4' starting at 00:00:15 and save as 'voice.wav'.",
      },
    ],
  },
  {
    id: "voxcpm",
    title: "Local Speech & Voice Cloning (VoxCPM)",
    subtitle: "Generate speech, design voices, and clone speakers locally on GPU",
    defaultOpen: false,
    prompts: [
      {
        label: "Basic Text-to-Speech (hello.wav)",
        fill: "Generate an audio file hello.wav saying: Welcome to YTD AI, running VoxCPM locally on my GPU.",
      },
      {
        label: "Voice Design with custom style & emotion",
        fill: "Generate intro.wav with a warm, calm female narrator voice saying: Tonight, we explore how local AI works.",
      },
      {
        label: "Clone a voice from a workspace audio clip",
        hint: "Place a 5–15 s reference clip in your workspace first",
        fill: "Clone the voice from voice.wav and generate cloned.wav saying: This is a test of my cloned voice.",
      },
      {
        label: "Generate narration & convert to MP3 with ffmpeg",
        fill: "Generate narration.wav saying: Thanks for watching! Don't forget to subscribe. Then convert it to narration.mp3.",
      },
    ],
  },
  {
    id: "dubbing",
    title: "SRT Translation & Video Dubbing",
    subtitle: "Duration-matched subtitle translation & full video dubbing with BGM",
    defaultOpen: false,
    prompts: [
      {
        label: "Translate an SRT file for TTS / dubbing sync",
        hint: "Matches spoken syllable budget per timestamp window",
        fill: "Translate 'video.en.srt' into Simplified Chinese matched for TTS dubbing timing and save as 'video.zh.srt'.",
      },
      {
        label: "Dub a 2-minute preview of a video",
        hint: "Clones speaker, preserves BGM, reusable for full run",
        fill: "Dub the first 2 minutes of 'video.mp4' into Chinese using 'video.en.srt', preserving the background music.",
      },
      {
        label: "Dub a full video into a lossless MP4",
        hint: "Auto-chains translation, Demucs, VoxCPM, and ffmpeg",
        fill: "Dub the full 'video.mp4' into Chinese using 'video.zh.srt' while keeping the original BGM and lossless video.",
      },
      {
        label: "Dub a video with a custom glossary / dictionary",
        hint: "Enforces preferred terms & avoids wrong translations",
        fill: "Dub into Chinese. Use this glossary: sister = 姐姐 (never 妹妹), Gilla = 吉拉, keep Slat as-is.",
      },
      {
        label: "Re-roll a single dubbed line with a new seed",
        hint: "Edit line number before sending",
        fill: "Regenerate line 0012 in 'dub_scratch/zh_lines' with seed 456 and re-assemble the dubbed audio and MP4.",
      },
    ],
  },
];
