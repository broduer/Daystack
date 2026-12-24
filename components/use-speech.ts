"use client";

import * as React from "react";

interface SpeechAlternativeLike {
  transcript: string;
}
interface SpeechResultLike {
  isFinal: boolean;
  0: SpeechAlternativeLike;
}
interface SpeechResultEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechResultLike>;
}
interface SpeechErrorEventLike {
  error: string;
}
interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((event: SpeechResultEventLike) => void) | null;
  onerror: ((event: SpeechErrorEventLike) => void) | null;
  onend: (() => void) | null;
}
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const scope = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

const ERROR_COPY: Record<string, string> = {
  "not-allowed": "Microphone access is blocked. Allow it in your browser settings to use voice.",
  "service-not-allowed": "Voice input is blocked in this browser. Type your note instead.",
  "audio-capture": "No microphone was found. Check your device and try again.",
  network: "Voice recognition needs a network connection right now. Type your note instead.",
  "language-not-supported": "Voice input does not support this language here. Type your note instead.",
};

export interface UseSpeechToTextOptions {
  onTranscript: (finalText: string, interimText: string) => void;
  onError?: (message: string) => void;
  onEnd?: () => void;
}

export function useSpeechToText({ onTranscript, onError, onEnd }: UseSpeechToTextOptions) {
  const [supported, setSupported] = React.useState(false);
  const [listening, setListening] = React.useState(false);
  const recognitionRef = React.useRef<SpeechRecognitionLike | null>(null);
  const onTranscriptRef = React.useRef(onTranscript);
  const onErrorRef = React.useRef(onError);
  const onEndRef = React.useRef(onEnd);

  React.useEffect(() => {
    onTranscriptRef.current = onTranscript;
    onErrorRef.current = onError;
    onEndRef.current = onEnd;
  });

  React.useEffect(() => {
    setSupported(Boolean(getSpeechCtor()));
    return () => {
      const recognition = recognitionRef.current;
      if (recognition) {
        recognition.onresult = null;
        recognition.onerror = null;
        recognition.onend = null;
        try {
          recognition.abort();
        } catch {
          // Ignore: the browser may already have stopped it.
        }
      }
      recognitionRef.current = null;
    };
  }, []);

  const stop = React.useCallback(() => {
    try {
      recognitionRef.current?.stop();
    } catch {
      setListening(false);
    }
  }, []);

  const start = React.useCallback(() => {
    const Ctor = getSpeechCtor();
    if (!Ctor) return false;
    if (recognitionRef.current) {
      try {
        recognitionRef.current.abort();
      } catch {
        // Ignore stale sessions.
      }
    }
    const recognition = new Ctor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = "en-US";
    recognition.onresult = (event) => {
      let finalText = "";
      let interimText = "";
      for (let i = 0; i < event.results.length; i += 1) {
        const result = event.results[i];
        const text = result[0]?.transcript ?? "";
        if (result.isFinal) finalText += `${text.trim()} `;
        else interimText += text;
      }
      onTranscriptRef.current(finalText.trim(), interimText.trim());
    };
    recognition.onerror = (event) => {
      const message = ERROR_COPY[event.error];
      if (message) onErrorRef.current?.(message);
      if (event.error !== "no-speech" && event.error !== "aborted") {
        setListening(false);
      }
    };
    recognition.onend = () => {
      if (recognitionRef.current === recognition) {
        recognitionRef.current = null;
        setListening(false);
        onEndRef.current?.();
      }
    };
    recognitionRef.current = recognition;
    try {
      recognition.start();
      setListening(true);
      return true;
    } catch {
      recognitionRef.current = null;
      setListening(false);
      onErrorRef.current?.("Voice input could not start. Tap the mic again, or type your note.");
      return false;
    }
  }, []);

  return { supported, listening, start, stop };
}
