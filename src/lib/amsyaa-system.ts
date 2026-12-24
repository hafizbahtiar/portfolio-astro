import { ApiClient } from "./api-client";
import { API_BASE_URL } from "./config";

// The AMSYAA client system's notice / pause switches. Owner only: backend GET|PATCH /owner/amsyaa-system
// (hono-workers services/amsyaa-system.ts), which reads and writes them live in the AMSYAA app.
export interface SystemSetting {
  slug: string;
  name: string;
  /** notice = banner for the client's founder and finance; pause = nobody can use the system. */
  effect: "notice" | "pause";
  enabled: boolean;
  message: string;
  updatedAt: string;
}

const PATH = "owner/amsyaa-system";

class AmsyaaSystemService extends ApiClient {
  constructor() {
    super(API_BASE_URL);
  }

  async list(): Promise<SystemSetting[]> {
    return (await this.get<SystemSetting[]>(PATH)) ?? [];
  }

  change(change: { slug: string; enabled: boolean; message?: string }): Promise<SystemSetting | null> {
    return this.patch<SystemSetting>(PATH, change);
  }
}

export const amsyaaSystemService = new AmsyaaSystemService();
