import { Check, Copy, Share } from "lucide-react";
import qrcode from "qrcode-generator";
import { useMemo, useState } from "react";
import { LOBBY } from "../../shared/protocol.ts";
import { Dialog } from "./Dialog.tsx";

export function InviteDialog({ id, path, onClose }: { id: string; path: string; onClose: () => void }) {
  const link = location.origin + path;
  const [copied, setCopied] = useState(false);

  const { cells, size } = useMemo(() => {
    const code = qrcode(0, "M");
    code.addData(link);
    code.make();
    const size = code.getModuleCount();
    let cells = "";
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (code.isDark(y, x)) cells += `M${x} ${y}h1v1h-1z`;
    return { cells, size };
  }, [link]);

  async function copy() {
    await navigator.clipboard.writeText(link);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <Dialog title="Bring someone in" onClose={onClose}>
      <div className="invite">
        <svg className="qr" viewBox={`-2 -2 ${size + 4} ${size + 4}`} role="img" aria-label="QR code for the room's link">
          <path d={cells} />
        </svg>
        <p>
          {id === LOBBY
            ? "The lobby is open to everyone, so share this anywhere."
            : "Anyone with this link can read the room, so only send it to people you want in here. The part after the # unlocks the messages and never reaches the server."}
        </p>
        <input readOnly value={link} aria-label="Link to this room" onFocus={(event) => event.target.select()} />
        <div className="row">
          <button type="button" className="button" onClick={copy}>{copied ? <Check /> : <Copy />} {copied ? "Copied" : "Copy link"}</button>
          {"share" in navigator && (
            <button type="button" className="button quiet" onClick={() => navigator.share({ url: link }).catch(() => {})}>
              <Share /> Share
            </button>
          )}
        </div>
      </div>
    </Dialog>
  );
}
