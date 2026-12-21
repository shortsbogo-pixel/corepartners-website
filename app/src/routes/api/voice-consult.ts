import { createFileRoute } from "@tanstack/react-router";
import { bindings } from "../../lib/bindings.server";
import {
  handleVoiceConsultGet,
  handleVoiceConsultPost,
  type VoiceEnv,
} from "../../lib/voice-consult.server";

export const Route = createFileRoute("/api/voice-consult")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const env = bindings() as unknown as VoiceEnv;
        return handleVoiceConsultGet(request, env);
      },
      POST: async ({ request }) => {
        const env = bindings() as unknown as VoiceEnv;
        return handleVoiceConsultPost(request, env);
      },
    },
  },
});
