import { Router } from "express";
import { z } from "zod";
import { asyncHandler, HttpError } from "../../http/errors.js";
import { validateBody } from "../../http/validate.js";

// The note key is a BN254 field element (32 bytes). The encryption key is an
// X-Wing (ML-KEM-768 + X25519) post-quantum public key: 1216 bytes.
export const ENCRYPTION_KEY_BYTES = 1216;
const noteKey = z.string().regex(/^0x[0-9a-fA-F]{64}$/, "expected 0x and 32 bytes of hex");
const encryptionKey = z
  .string()
  .regex(/^0x[0-9a-fA-F]{2432}$/, "expected 0x and 1216 bytes of hex (an X-Wing public key)");
export const publishKeysRequest = z.object({
  noteKey,
  encryptionKey,
  signature: z.string().regex(/^[A-Za-z0-9+/]{86}==$/, "expected a base64 ed25519 signature"),
});

export function createZkKeysRouter({ service, requireAuth }) {
  const router = Router();

  router.put(
    "/api/zk/keys",
    requireAuth,
    validateBody(publishKeysRequest),
    asyncHandler(async (req, res) => {
      res.status(200).json({ keys: await service.publish(req.user.id, req.body) });
    })
  );

  router.get(
    "/api/zk/keys/:username",
    requireAuth,
    asyncHandler(async (req, res) => {
      const name = req.params.username.trim().toLowerCase().replace(/^@/, "");
      if (!name || name.length > 64) throw new HttpError(404, "User not found");
      res.status(200).json({ keys: await service.lookup(name) });
    })
  );

  return router;
}
