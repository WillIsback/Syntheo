import { commands } from "~/types/tauri.gen";

// Issue 900 : le plugin HTTP de Tauri ne transmet que « error sending request
// for url (…) », que le serveur soit éteint ou que son certificat soit
// refusé. Après un échec réseau, la commande `server_certificate_rejected`
// refait la requête avec les mêmes racines de confiance et lit la cause.

export type CertificateCheck = (url: string) => Promise<boolean>;

export const checkServerCertificate: CertificateCheck = async (url) => {
  if (!url.startsWith("https://")) return false;
  try {
    const result = await commands.serverCertificateRejected(url);
    return result.status === "ok" && result.data;
  } catch {
    return false;
  }
};
