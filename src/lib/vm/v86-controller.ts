import type { V86 as V86Instance, V86Options } from "v86";
import { V86_LOCAL_ASSETS } from "@/lib/config";
import type {
  AssetDownloadProgress,
  DebianFsEntry,
  HotUpdateResult,
  NetworkRelayType,
  TerminalGeometry,
  UserCredentials,
  VMBootMedia,
  VMLifecycleStatus,
  VMRuntimeConfig,
} from "@/types/vm";
import {
  CONTROL_ERR_MARKER,
  CONTROL_OK_MARKER,
  CONTROL_RES_PREFIX,
  CONTROL_RES_SUFFIX,
  MT_INIT_BOOTSTRAP_CMD,
  PROBE_READY_MARKER,
  PROVISION_OK_MARKER,
  TERMINAL_EXIT_OSC,
  buildCleanup9pFileScript,
  buildControlChannelPacket,
  buildControlQueryPacket,
  buildDeletePathScript,
  buildEnsureExitHookScript,
  buildExportHomeTarScript,
  buildGetTerminalCwdScript,
  buildHomeDiskUsageScript,
  buildHotHostnameScript,
  buildHotPasswordScript,
  buildHotResizeScript,
  buildHotUsernameCleanupScript,
  buildHotUsernamePrepareScript,
  buildImportHomeTarScript,
  buildInitialProvisioningScript,
  buildMkdirScript,
  buildReadFileScript,
  buildRenamePathScript,
  buildSetHomeReadOnlyScript,
  buildSafeListDirScript,
  buildSwitchToUserCommand,
  buildTouchFileScript,
  buildWriteFileScript,
  posixSingleQuote,
} from "./debian-provisioner";
import { loadV86Constructor } from "./load-v86";
import { normalizeV86RelayUrl } from "./session-intent";

export interface V86ControllerCallbacks {
  onStatusChange?: (status: VMLifecycleStatus, detail: string) => void;
  onSerialOutput?: (text: string) => void;
  onBootLog?: (chunk: string) => void;
  onDownloadProgress?: (progress: AssetDownloadProgress) => void;
  onReady?: () => void;
  onTerminalExit?: () => void;
  onError?: (message: string) => void;
}

export interface V86StartParams {
  runtimeConfig: VMRuntimeConfig;
  media: VMBootMedia;
  credentials: UserCredentials;
  geometry: TerminalGeometry;
  relayUrl?: string;
  relayType?: NetworkRelayType;
}

type ProvisionPhase =
  | "idle"
  | "waiting-login-or-shell"
  | "waiting-root-password"
  | "running-provision-script"
  | "switching-to-user"
  | "revealed";

const MAX_BOOT_LOG_CHARS = 32_000;
const SERIAL_FLUSH_INTERVAL_MS = 16;

export class V86DebianController {
  private emulator: V86Instance | null = null;
  private callbacks: V86ControllerCallbacks;
  private status: VMLifecycleStatus = "idle";
  private phase: ProvisionPhase = "idle";

  private credentials: UserCredentials | null = null;
  private geometry: TerminalGeometry = { cols: 80, rows: 24 };
  private lastSyncedGeometry: TerminalGeometry | null = null;
  private resizeDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private hasNetworkRelay = false;
  private destroyed = false;

  // Flux UTF-8 port série 0 (terminal principal)
  private readonly serial0Encoder = new TextEncoder();
  private serial0Decoder = new TextDecoder("utf-8", { fatal: false });
  private serial0ByteQueue: number[] = [];
  private serial0FlushTimer: ReturnType<typeof setTimeout> | null = null;
  private hiddenStreamBuffer = "";
  private revealedTail = "";
  private respawningShell = false;
  private respawnBuffer = "";
  private respawnTimeout: ReturnType<typeof setTimeout> | null = null;

  // Flux port série 1 (canal de contrôle hors-bande /dev/ttyS1)
  private serial1Decoder = new TextDecoder("utf-8", { fatal: false });
  private serial1Buffer = "";
  private controlPendingResolvers: Array<{
    resolve: (ok: boolean) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];
  private queryPendingResolvers = new Map<
    string,
    {
      resolve: (output: string | null) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private querySeq = 0;
  private controlQueue: Promise<unknown> = Promise.resolve();

  // Garde-fous de séquence boot
  private loginSentCount = 0;
  private probeInterval: ReturnType<typeof setInterval> | null = null;
  private revealTimeout: ReturnType<typeof setTimeout> | null = null;
  private provisionTimeout: ReturnType<typeof setTimeout> | null = null;

  constructor(callbacks: V86ControllerCallbacks = {}) {
    this.callbacks = callbacks;
  }

  public getStatus(): VMLifecycleStatus {
    return this.status;
  }

  public isRevealed(): boolean {
    return this.phase === "revealed";
  }

  public async start(params: V86StartParams): Promise<void> {
    this.destroyed = false;
    this.credentials = { ...params.credentials };
    this.geometry = { ...params.geometry };
    this.loginSentCount = 0;
    this.hiddenStreamBuffer = "";
    this.serial1Buffer = "";
    this.clearTimers();

    const effectiveRelayUrl = normalizeV86RelayUrl(
      params.relayUrl ?? params.runtimeConfig.networkRelayUrl,
      params.relayType ?? params.runtimeConfig.networkRelayType
    );
    this.hasNetworkRelay = Boolean(effectiveRelayUrl);

    const hasDiskSource = Boolean(
      params.media.hdaFile || params.media.hdaBuffer || params.media.hdaUrl
    );
    if (!hasDiskSource) {
      this.setStatus(
        "needs-image",
        "Aucune image disque Debian n'est configurée ou chargée localement."
      );
      return;
    }

    const hasSnapshot = Boolean(
      params.media.stateBuffer || params.media.stateUrl
    );

    // Tentative avec snapshot rapide si fourni, sinon boot complet direct.
    if (hasSnapshot) {
      try {
        await this.bootInstance(params, effectiveRelayUrl, true);
        return;
      } catch (snapshotErr) {
        if (this.destroyed) return;
        const reason =
          snapshotErr instanceof Error
            ? snapshotErr.message
            : "Snapshot mémoire invalide ou incompatible";
        this.callbacks.onBootLog?.(
          `\r\n[SIMPLE VM] Échec du snapshot rapide (${reason}). Bascule propre sur un démarrage complet Debian...\r\n`
        );
        await this.disposeEmulatorOnly();
      }
    }

    // Boot complet Debian 12 (ou fallback propre si snapshot indisponible)
    await this.bootInstance(params, effectiveRelayUrl, false);
  }

  private async bootInstance(
    params: V86StartParams,
    effectiveRelayUrl: string,
    useSnapshot: boolean
  ): Promise<void> {
    this.setStatus(
      "booting",
      useSnapshot
        ? params.media.isSavedUserSession
          ? "Restauration de votre session Debian sauvegardée..."
          : "Chargement du snapshot mémoire rapide Debian..."
        : "Démarrage complet du noyau Linux Debian..."
    );

    const V86Ctor = await loadV86Constructor();

    if (this.destroyed) return;

    const options: V86Options = {
      wasm_path: V86_LOCAL_ASSETS.wasmPath,
      memory_size: params.runtimeConfig.memoryMb * 1024 * 1024,
      vga_memory_size: params.runtimeConfig.vgaMemoryMb * 1024 * 1024,
      bios: params.media.biosBuffer
        ? { buffer: params.media.biosBuffer }
        : { url: V86_LOCAL_ASSETS.biosPath },
      vga_bios: params.media.vgaBiosBuffer
        ? { buffer: params.media.vgaBiosBuffer }
        : { url: V86_LOCAL_ASSETS.vgaBiosPath },
      hda: params.media.hdaFile
        ? ({
            buffer: params.media.hdaFile,
            async: true,
          } as unknown as V86Options["hda"])
        : params.media.hdaBuffer
          ? { buffer: params.media.hdaBuffer }
          : params.media.hdaSizeBytes
            ? ({
                url: params.media.hdaUrl!,
                async: true,
                size: params.media.hdaSizeBytes,
                // Regroupe les lectures IDE en chunks alignés 2 Mo + cache RAM lecture v86
                // (jamais écrit dans save_state) -> réduit drastiquement les roundtrips HTTP pour gcc/nano
                fixed_chunk_size: 2097152,
              } as unknown as V86Options["hda"])
            : {
                url: params.media.hdaUrl!,
              },
      // Disque personnel virtio-9p (256 Go libres montés sur /home + pont rapide JS <-> Debian)
      filesystem: {},
      acpi: true,
      fastboot: true,
      uart1: true,
      disable_keyboard: true,
      disable_mouse: true,
      disable_speaker: true,
      autostart: true,
    };

    if (useSnapshot) {
      if (params.media.stateBuffer) {
        options.initial_state = { buffer: params.media.stateBuffer };
      } else if (params.media.stateUrl) {
        options.initial_state = { url: params.media.stateUrl };
      }
      options.preserve_mac_from_state_image = true;
    }

    if (effectiveRelayUrl) {
      options.net_device = {
        // ne2k correspond exactement au périphérique PCI présent dans debian12-init.state.gz et les snapshots OPFS
        type: "ne2k",
        relay_url: effectiveRelayUrl,
        dns_method: effectiveRelayUrl === "fetch" ? "static" : "doh",
        masquerade: true,
      };
    }

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const failOnce = (err: Error) => {
        if (settled) return;
        settled = true;
        reject(err);
      };
      const succeedOnce = () => {
        if (settled) return;
        settled = true;
        resolve();
      };

      try {
        const emulator = new V86Ctor(options);
        this.emulator = emulator;

        emulator.add_listener("download-progress", (evt) => {
          if (this.destroyed) return;
          const total = evt.lengthComputable && evt.total > 0 ? evt.total : null;
          const percent =
            total && total > 0
              ? Math.min(100, Math.round((evt.loaded / total) * 100))
              : null;
          this.callbacks.onDownloadProgress?.({
            assetName: evt.file_name || "Debian",
            loadedBytes: evt.loaded,
            totalBytes: total,
            percent,
            fromCache: false,
          });
        });

        emulator.add_listener("download-error", (evt) => {
          if (this.destroyed) return;
          const fileName = evt.file_name || "fichier VM";
          const isSnapshotError =
            useSnapshot &&
            params.media.stateUrl &&
            fileName.includes(params.media.stateUrl);

          if (isSnapshotError) {
            failOnce(
              new Error(`Téléchargement du snapshot impossible (${fileName})`)
            );
            return;
          }

          const errMsg = `Échec du téléchargement de ${fileName}. Vérifiez l'URL CDN et les en-têtes CORS/CORP.`;
          this.setStatus("error", errMsg);
          this.callbacks.onError?.(errMsg);
          failOnce(new Error(errMsg));
        });

        emulator.add_listener("serial0-output-byte", (byte) => {
          if (this.destroyed) return;
          this.enqueueSerial0Byte(byte);
        });

        emulator.add_listener("serial1-output-byte", (byte) => {
          if (this.destroyed) return;
          this.handleSerial1Byte(byte);
        });

        emulator.add_listener("emulator-ready", () => {
          if (this.destroyed) return;
          succeedOnce();

          if (useSnapshot && params.media.isSavedUserSession) {
            // Reprise directe d'une session utilisateur déjà provisionnée dans OPFS
            this.phase = "revealed";
            this.setStatus("ready", "Session Debian restaurée.");
            this.callbacks.onReady?.();
            // Redessine le vrai prompt Bash (vrai $PWD + vrai tampon readline, zéro désynchronisation)
            setTimeout(() => {
              if (!this.destroyed && this.emulator) {
                this.syncTerminalSize(this.geometry, true);
                this.sendSerial0Utf8("\x0c");
                if (this.credentials) {
                  void this.sendControlScript(
                    buildEnsureExitHookScript(
                      this.credentials.username,
                      this.hasNetworkRelay
                    ),
                    20_000
                  );
                }
              }
            }, 350);
            return;
          }

          // Stage directement sur le disque virtio-9p (0 risque de troncature UART ttyS0) :
          // 1) Le script de provisioning `/.mt-init.sh`
          // 2) L'éventuelle archive `/home` sauvegardée dans OPFS (`/.mt-restore.tar.gz`)
          const startProvisioning = () => {
            if (!this.destroyed) {
              this.beginProvisioningStateMachine(useSnapshot);
            }
          };

          const stagingTasks: Array<Promise<unknown>> = [];
          if (this.credentials) {
            const initScript = buildInitialProvisioningScript(
              this.credentials,
              this.geometry,
              this.hasNetworkRelay
            );
            stagingTasks.push(
              emulator
                .create_file("/.mt-init.sh", new TextEncoder().encode(initScript))
                .catch(() => undefined)
            );
          }
          if (
            params.media.homeArchiveBuffer &&
            params.media.homeArchiveBuffer.byteLength > 0
          ) {
            stagingTasks.push(
              emulator
                .create_file(
                  "/.mt-restore.tar.gz",
                  new Uint8Array(params.media.homeArchiveBuffer)
                )
                .catch(() => undefined)
            );
          }

          void Promise.all(stagingTasks).finally(startProvisioning);
        });
      } catch (err) {
        failOnce(
          err instanceof Error
            ? err
            : new Error("Erreur lors de l'initialisation de v86.")
        );
      }
    });
  }

  private beginProvisioningStateMachine(fromInitialSnapshot: boolean): void {
    this.phase = "waiting-login-or-shell";
    this.setStatus(
      "booting",
      fromInitialSnapshot
        ? "Réveil de la console série Debian..."
        : "Démarrage du noyau Linux Debian (ttyS0)..."
    );

    // Si on part d'un snapshot déjà sur un shell root, un retour chariot + sonde déclenche
    // immédiatement la détection sans attendre un long timeout.
    if (fromInitialSnapshot) {
      setTimeout(() => {
        if (!this.destroyed && this.phase === "waiting-login-or-shell") {
          this.emulator?.serial0_send(`\necho ${PROBE_READY_MARKER}\n`);
        }
      }, 600);
    }

    // Sonde douce périodique si la console reste silencieuse après le boot
    let ticks = 0;
    this.probeInterval = setInterval(() => {
      if (this.destroyed || this.phase !== "waiting-login-or-shell") {
        if (this.probeInterval) {
          clearInterval(this.probeInterval);
          this.probeInterval = null;
        }
        return;
      }
      ticks += 1;
      // Toutes les 4 secondes après 4s d'attente, réveille getty / shell
      if (ticks >= 2) {
        this.emulator?.serial0_send("\n");
      }
    }, 2500);
  }

  private enqueueSerial0Byte(byte: number): void {
    this.serial0ByteQueue.push(byte & 0xff);
    if (this.serial0FlushTimer === null) {
      this.serial0FlushTimer = setTimeout(() => {
        this.serial0FlushTimer = null;
        this.flushSerial0Queue();
      }, SERIAL_FLUSH_INTERVAL_MS);
    }
  }

  private flushSerial0Queue(): void {
    if (this.serial0ByteQueue.length === 0 || this.destroyed) return;
    const chunk = new Uint8Array(this.serial0ByteQueue);
    this.serial0ByteQueue.length = 0;

    const text = this.serial0Decoder.decode(chunk, { stream: true });
    if (!text) return;

    if (this.phase === "revealed") {
      if (this.respawningShell) {
        this.handleRespawningSerialOutput(text);
        return;
      }

      const combined = this.revealedTail + text;
      if (combined.includes(TERMINAL_EXIT_OSC)) {
        this.revealedTail = "";
        this.beginShellRespawn();
        return;
      }

      this.revealedTail = combined.slice(-TERMINAL_EXIT_OSC.length);
      this.callbacks.onSerialOutput?.(text);
      return;
    }

    // Avant la révélation : la sortie boot/provisioning est masquée derrière le loader
    // mais enregistrée dans le journal optionnel et analysée par la machine à états.
    this.callbacks.onBootLog?.(text);
    this.hiddenStreamBuffer += text;
    if (this.hiddenStreamBuffer.length > MAX_BOOT_LOG_CHARS) {
      this.hiddenStreamBuffer = this.hiddenStreamBuffer.slice(
        -MAX_BOOT_LOG_CHARS
      );
    }

    this.processHiddenSerialOutput();
  }

  private processHiddenSerialOutput(): void {
    if (!this.emulator || !this.credentials) return;

    const tail = this.hiddenStreamBuffer.slice(-600);
    // Supprime les séquences ANSI pour des détections de prompt fiables
    const cleanTail = tail.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "");

    if (this.phase === "waiting-login-or-shell") {
      // Cas 1 : Shell root déjà prêt (autologin ttyS0 ou snapshot root)
      const rootShellDetected =
        cleanTail.includes(PROBE_READY_MARKER) ||
        /(?:^|\n)root@[^\n#]+#\s*$/.test(cleanTail) ||
        /(?:^|\n)(?:~|\/root|\/)\s*#\s*$/.test(cleanTail);

      if (rootShellDetected) {
        this.launchProvisionScript();
        return;
      }

      // Cas 2 : Prompt login classique Debian
      if (/(?:^|\n)[^\n]*login:\s*$/i.test(cleanTail) && this.loginSentCount < 3) {
        this.loginSentCount += 1;
        this.phase = "waiting-root-password";
        this.setStatus("booting", "Authentification console système (ttyS0)...");
        this.emulator.serial0_send("root\n");
        return;
      }
    }

    if (this.phase === "waiting-root-password") {
      // Autologin sans mot de passe ou connexion réussie directement au shell root
      if (
        /(?:^|\n)root@[^\n#]+#\s*$/.test(cleanTail) ||
        /(?:^|\n)(?:~|\/root|\/)\s*#\s*$/.test(cleanTail)
      ) {
        this.launchProvisionScript();
        return;
      }

      // Si Debian demande un mot de passe par défaut lors du premier boot
      if (/Password:\s*$/i.test(cleanTail)) {
        this.emulator.serial0_send("debian\n");
        this.phase = "waiting-login-or-shell";
        return;
      }
    }

    if (this.phase === "running-provision-script") {
      const provisionDoneRegex = new RegExp(
        `(?:^|\\r?\\n)${PROVISION_OK_MARKER}(?:\\r?\\n|$)`
      );
      if (provisionDoneRegex.test(this.hiddenStreamBuffer)) {
        this.transitionToUserShell();
      }
      return;
    }

    if (this.phase === "switching-to-user") {
      const escapedUser = this.credentials.username.replace(
        /[.*+?^${}()|[\]\\]/g,
        "\\$&"
      );
      const escapedHost = this.credentials.hostname.replace(
        /[.*+?^${}()|[\]\\]/g,
        "\\$&"
      );
      // Attend strictement le vrai prompt `utilisateur@machine:...$` avant de lever l'écran de chargement
      const userPromptRegex = new RegExp(
        `(?:^|\\r?\\n)${escapedUser}@${escapedHost}[^\\n]*\\$\\s*$`
      );

      if (userPromptRegex.test(cleanTail)) {
        this.revealTerminal();
      }
    }
  }

  private launchProvisionScript(): void {
    if (!this.emulator || !this.credentials) return;
    if (this.probeInterval) {
      clearInterval(this.probeInterval);
      this.probeInterval = null;
    }

    this.phase = "running-provision-script";
    this.hiddenStreamBuffer = "";
    this.setStatus(
      "provisioning",
      `Configuration de ${this.credentials.username}@${this.credentials.hostname} et des mots de passe...`
    );

    // Stage (ou re-stage après restart) le script en binaire sur fs9p (/home/.mt-init.sh)
    // puis déclenche son exécution via une mini-ligne < 240 octets sur ttyS0 (zéro troncature série).
    const initScript = buildInitialProvisioningScript(
      this.credentials,
      this.geometry,
      this.hasNetworkRelay
    );
    void this.emulator
      .create_file("/.mt-init.sh", new TextEncoder().encode(initScript))
      .catch(() => undefined)
      .finally(() => {
        if (!this.destroyed && this.phase === "running-provision-script") {
          this.emulator?.serial0_send(MT_INIT_BOOTSTRAP_CMD);
        }
      });

    // Garde-fou large pour laisser useradd/chpasswd/PAM terminer via HTTP Range
    this.provisionTimeout = setTimeout(() => {
      if (!this.destroyed && this.phase === "running-provision-script") {
        this.transitionToUserShell();
      }
    }, 90_000);
  }

  private transitionToUserShell(): void {
    if (!this.emulator || !this.credentials) return;
    if (this.provisionTimeout) {
      clearTimeout(this.provisionTimeout);
      this.provisionTimeout = null;
    }
    if (this.respawnTimeout) {
      clearTimeout(this.respawnTimeout);
      this.respawnTimeout = null;
    }
    if (this.resizeDebounceTimer) {
      clearTimeout(this.resizeDebounceTimer);
      this.resizeDebounceTimer = null;
    }
    this.lastSyncedGeometry = null;
    this.respawningShell = false;
    this.respawnBuffer = "";
    this.revealedTail = "";

    this.phase = "switching-to-user";
    this.hiddenStreamBuffer = "";
    this.setStatus(
      "provisioning",
      `Ouverture de la session ${this.credentials.username}@${this.credentials.hostname}...`
    );

    const switchCmd = buildSwitchToUserCommand(
      this.credentials.username,
      this.geometry
    );
    this.emulator.serial0_send(switchCmd);

    // Fallback large pour laisser `exec su - <user>` afficher le vrai prompt utilisateur
    this.revealTimeout = setTimeout(() => {
      if (!this.destroyed && this.phase === "switching-to-user") {
        this.revealTerminal();
      }
    }, 65_000);
  }

  private renderCleanPromptInXterm(): void {
    if (this.destroyed || !this.credentials) return;
    const u = this.credentials.username.trim();
    const h = this.credentials.hostname.trim();
    this.callbacks.onSerialOutput?.(
      `\x1b[2J\x1b[3J\x1b[H\x1b[01;32m${u}@${h}\x1b[00m:\x1b[01;34m~\x1b[00m$ `
    );
  }

  private revealTerminal(): void {
    if (this.destroyed || this.phase === "revealed") return;
    this.clearTimers();
    this.phase = "revealed";
    this.hiddenStreamBuffer = "";

    this.setStatus("ready", "Machine Debian prête.");
    this.callbacks.onReady?.();

    // Affiche directement le prompt Debian propre dans xterm sans envoyer \x0c sur ttyS0
    // (évite définitivement l'affichage du caractère parasite `^L` au premier démarrage).
    setTimeout(() => {
      if (!this.destroyed && this.emulator) {
        this.renderCleanPromptInXterm();
      }
    }, 80);
  }

  private beginShellRespawn(): void {
    if (this.destroyed) return;
    this.respawningShell = true;
    this.respawnBuffer = "";
    if (this.respawnTimeout) {
      clearTimeout(this.respawnTimeout);
    }

    // Ferme immédiatement la fenêtre Terminal (comme un vrai terminal Linux)
    this.callbacks.onTerminalExit?.();

    // Garde-fou : réactive la sortie si agetty met trop longtemps à redémarrer
    this.respawnTimeout = setTimeout(() => {
      if (!this.destroyed && this.respawningShell) {
        this.finishShellRespawn();
      }
    }, 15_000);
  }

  private handleRespawningSerialOutput(text: string): void {
    this.respawnBuffer += text;
    if (this.respawnBuffer.length > 4096) {
      this.respawnBuffer = this.respawnBuffer.slice(-4096);
    }
    if (!this.credentials) return;

    const cleanTail = this.respawnBuffer
      .slice(-600)
      .replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "");
    const escapedUser = this.credentials.username.replace(
      /[.*+?^${}()|[\]\\]/g,
      "\\$&"
    );
    const escapedHost = this.credentials.hostname.replace(
      /[.*+?^${}()|[\]\\]/g,
      "\\$&"
    );
    const userPromptRegex = new RegExp(
      `(?:^|\\r?\\n)${escapedUser}@${escapedHost}[^\\n]*\\$\\s*$`
    );

    if (userPromptRegex.test(cleanTail)) {
      this.finishShellRespawn();
    }
  }

  private finishShellRespawn(): void {
    if (this.respawnTimeout) {
      clearTimeout(this.respawnTimeout);
      this.respawnTimeout = null;
    }
    if (this.resizeDebounceTimer) {
      clearTimeout(this.resizeDebounceTimer);
      this.resizeDebounceTimer = null;
    }
    this.lastSyncedGeometry = null;
    this.respawningShell = false;
    this.respawnBuffer = "";
    this.revealedTail = "";
    void this.syncTerminalSize(this.geometry);
    this.callbacks.onSerialOutput?.("\x1bc");
    setTimeout(() => {
      if (!this.destroyed && this.emulator && !this.respawningShell) {
        this.renderCleanPromptInXterm();
      }
    }, 100);
  }

  private decodeBase64Utf8(b64: string): string {
    const clean = b64.replace(/[^A-Za-z0-9+/=]/g, "");
    if (!clean) return "";
    try {
      const binary = atob(clean);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    } catch {
      return "";
    }
  }

  private handleSerial1Byte(byte: number): void {
    const text = this.serial1Decoder.decode(new Uint8Array([byte & 0xff]), {
      stream: true,
    });
    if (!text) return;
    this.serial1Buffer += text;
    if (this.serial1Buffer.length > 524_288) {
      this.serial1Buffer = this.serial1Buffer.slice(-262_144);
    }

    // 1. Vérifie d'abord les réponses de requêtes `MTQRY` (`__MT_RES__:<qid>:<b64>:__MT_END__`)
    while (true) {
      const prefixIdx = this.serial1Buffer.indexOf(CONTROL_RES_PREFIX);
      if (prefixIdx === -1) break;
      const suffixIdx = this.serial1Buffer.indexOf(
        CONTROL_RES_SUFFIX,
        prefixIdx + CONTROL_RES_PREFIX.length
      );
      if (suffixIdx === -1) break;

      const body = this.serial1Buffer.slice(
        prefixIdx + CONTROL_RES_PREFIX.length,
        suffixIdx
      );
      this.serial1Buffer =
        this.serial1Buffer.slice(0, prefixIdx) +
        this.serial1Buffer.slice(suffixIdx + CONTROL_RES_SUFFIX.length);

      const sepIdx = body.indexOf(":");
      if (sepIdx !== -1) {
        const qid = body.slice(0, sepIdx);
        const b64 = body.slice(sepIdx + 1);
        const pending = this.queryPendingResolvers.get(qid);
        if (pending) {
          this.queryPendingResolvers.delete(qid);
          clearTimeout(pending.timer);
          pending.resolve(this.decodeBase64Utf8(b64));
        }
      }
    }

    // 2. Vérifie ensuite les acquittements `MTCMD` (`__MT_CTL_OK__` / `__MT_CTL_ERR__`)
    const okIdx = this.serial1Buffer.indexOf(CONTROL_OK_MARKER);
    const errIdx = this.serial1Buffer.indexOf(CONTROL_ERR_MARKER);
    if (okIdx === -1 && errIdx === -1) return;

    const succeeded =
      okIdx !== -1 && (errIdx === -1 || okIdx < errIdx);
    const cutAt = succeeded
      ? okIdx + CONTROL_OK_MARKER.length
      : errIdx + CONTROL_ERR_MARKER.length;
    this.serial1Buffer = this.serial1Buffer.slice(cutAt);

    const pending = this.controlPendingResolvers.shift();
    if (pending) {
      clearTimeout(pending.timer);
      pending.resolve(succeeded);
    }
  }

  /**
   * Envoie une chaîne UTF-8 correctement encodée en octets sur /dev/ttyS0.
   * IMPORTANT : `v86.serial0_send()` utilise `charCodeAt()` (Latin-1), ce qui corrompt
   * les accents français (`é`, `è`, `à`, `ç`...) en octets UTF-8 invalides (`0xE9`),
   * désynchronise readline/xterm et permet à Backspace d'effacer la fin du prompt (`:~$ `).
   */
  private sendSerial0Utf8(text: string): void {
    if (!this.emulator || this.destroyed || !text) return;
    if (typeof this.emulator.serial_send_bytes === "function") {
      this.emulator.serial_send_bytes(0, this.serial0Encoder.encode(text));
    } else {
      this.emulator.serial0_send(text);
    }
  }

  /**
   * Envoie des données brutes saisies ou collées dans xterm.js vers /dev/ttyS0.
   */
  public sendInput(data: string): void {
    if (
      !this.emulator ||
      this.destroyed ||
      this.phase !== "revealed" ||
      this.respawningShell
    ) {
      return;
    }
    this.sendSerial0Utf8(data);
  }

  private enqueueControlTask<T>(task: () => Promise<T>): Promise<T> {
    const next = this.controlQueue.then(task, task);
    this.controlQueue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  /**
   * Envoie des octets sur /dev/ttyS1 par petits paquets (12 octets / 6 ms)
   * pour ne jamais saturer le FIFO matériel de 16 octets de l'UART 16550A,
   * avec annulation propre si le délai expire (zéro entrelacement).
   */
  private sendSerial1Paced(
    bytes: Uint8Array,
    token: { cancelled: boolean }
  ): void {
    let offset = 0;
    const CHUNK = 12;
    const step = () => {
      if (token.cancelled || this.destroyed || !this.emulator || offset >= bytes.length) {
        return;
      }
      const slice = bytes.subarray(
        offset,
        Math.min(offset + CHUNK, bytes.length)
      );
      try {
        this.emulator.serial_send_bytes(1, slice);
      } catch {
        return;
      }
      offset += CHUNK;
      if (offset < bytes.length && !token.cancelled) {
        setTimeout(step, 6);
      }
    };
    step();
  }

  /**
   * Envoie une commande root silencieuse via le canal hors-bande /dev/ttyS1.
   */
  private sendControlScript(
    shellScript: string,
    timeoutMs = 12_000
  ): Promise<boolean> {
    return this.enqueueControlTask(() => {
      if (!this.emulator || this.destroyed) {
        return Promise.resolve(false);
      }
      const packet = buildControlChannelPacket(shellScript);
      const bytes = new TextEncoder().encode(packet);
      const token = { cancelled: false };

      return new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => {
          token.cancelled = true;
          const idx = this.controlPendingResolvers.findIndex(
            (entry) => entry.resolve === resolve
          );
          if (idx !== -1) this.controlPendingResolvers.splice(idx, 1);
          resolve(false);
        }, timeoutMs);

        this.controlPendingResolvers.push({
          resolve: (ok) => {
            token.cancelled = true;
            resolve(ok);
          },
          timer,
        });
        this.sendSerial1Paced(bytes, token);
      });
    });
  }

  /**
   * Exécute une requête silencieuse sur /dev/ttyS1 et renvoie son stdout UTF-8.
   */
  private runControlQuery(
    shellScript: string,
    timeoutMs = 15_000
  ): Promise<string | null> {
    return this.enqueueControlTask(() => {
      if (!this.emulator || this.destroyed || this.phase !== "revealed") {
        return Promise.resolve(null);
      }
      this.querySeq += 1;
      const qid = `q${this.querySeq}`;
      const packet = buildControlQueryPacket(qid, shellScript);
      const bytes = new TextEncoder().encode(packet);
      const token = { cancelled: false };

      return new Promise<string | null>((resolve) => {
        const timer = setTimeout(() => {
          token.cancelled = true;
          this.queryPendingResolvers.delete(qid);
          resolve(null);
        }, timeoutMs);

        this.queryPendingResolvers.set(qid, {
          resolve: (out) => {
            token.cancelled = true;
            resolve(out);
          },
          timer,
        });
        this.sendSerial1Paced(bytes, token);
      });
    });
  }

  /**
   * Liste les fichiers et dossiers réels d'un chemin Debian 12.
   * Renvoie `null` en cas de timeout/indisponibilité (pour ne jamais afficher "dossier vide" à tort).
   */
  public async listDirectory(
    dirPath: string,
    includeHidden = false
  ): Promise<DebianFsEntry[] | null> {
    const raw = await this.runControlQuery(
      buildSafeListDirScript(dirPath, includeHidden),
      10_000
    );
    if (raw === null) return null;

    const normalizedBase =
      dirPath === "/" ? "" : dirPath.replace(/\/+$/, "");
    const entries: DebianFsEntry[] = [];

    for (const line of raw.split(/\r?\n/)) {
      if (!line) continue;
      const parts = line.split("\t");
      if (parts.length < 5) continue;
      const [rawType, rawSize, rawMtime, permissions, ...nameParts] = parts;
      const name = nameParts.join("\t");
      if (!name || name === "." || name === "..") continue;

      const lowerType = rawType.toLowerCase();
      const type: DebianFsEntry["type"] =
        lowerType === "dir" || lowerType === "directory"
          ? "dir"
          : lowerType === "symlink" || lowerType === "symbolic link"
            ? "symlink"
            : "file";
      const sizeBytes = Number.parseInt(rawSize, 10);
      const mtimeEpoch = Number.parseInt(rawMtime, 10);

      entries.push({
        name,
        path: `${normalizedBase}/${name}`,
        type,
        sizeBytes: Number.isFinite(sizeBytes) ? sizeBytes : 0,
        permissions: permissions || "----------",
        mtimeEpoch: Number.isFinite(mtimeEpoch) ? mtimeEpoch : 0,
      });
    }

    entries.sort((a, b) => {
      if (a.type === "dir" && b.type !== "dir") return -1;
      if (a.type !== "dir" && b.type === "dir") return 1;
      return a.name.localeCompare(b.name, "fr", { sensitivity: "base" });
    });
    return entries;
  }

  public async readTextFile(filePath: string): Promise<string> {
    const raw = await this.runControlQuery(buildReadFileScript(filePath), 10_000);
    return raw ?? "";
  }

  public async writeTextFile(
    filePath: string,
    content: string,
    ownerUser: string
  ): Promise<boolean> {
    return this.sendControlScript(
      buildWriteFileScript(filePath, content, ownerUser),
      10_000
    );
  }

  public async createDirectory(
    dirPath: string,
    ownerUser: string
  ): Promise<boolean> {
    return this.sendControlScript(buildMkdirScript(dirPath, ownerUser), 8000);
  }

  public async createFile(
    filePath: string,
    ownerUser: string
  ): Promise<boolean> {
    return this.sendControlScript(buildTouchFileScript(filePath, ownerUser), 8000);
  }

  public async renamePath(oldPath: string, newPath: string): Promise<boolean> {
    return this.sendControlScript(buildRenamePathScript(oldPath, newPath), 8000);
  }

  public async deletePath(
    targetPath: string,
    trashDir: string,
    permanent = false
  ): Promise<boolean> {
    return this.sendControlScript(
      buildDeletePathScript(targetPath, trashDir, permanent),
      8000
    );
  }

  /**
   * Passe `/home` en lecture seule (`mount -o remount,ro /home`) lorsque le stockage
   * est plein, ou le repasse en lecture/écriture (`remount,rw`) dès que l'utilisateur
   * change de stockage ou libère de l'espace.
   */
  public async setHomeReadOnly(readOnly: boolean): Promise<boolean> {
    if (!this.emulator || this.destroyed || this.phase !== "revealed") {
      return false;
    }
    const ok = await this.sendControlScript(
      buildSetHomeReadOnlyScript(readOnly),
      8_000
    );
    if (ok && readOnly) {
      this.callbacks.onSerialOutput?.(
        "\r\n\x1b[1;31m[SIMPLE VM · STOCKAGE PLEIN]\x1b[0m /home passé en lecture seule (création/modification bloquée).\r\n" +
          "\x1b[33m→ Basculez vers Google Drive / Disque PC ou libérez de l'espace dans la fenêtre qui s'affiche.\x1b[0m\r\n"
      );
    } else if (ok && !readOnly) {
      this.callbacks.onSerialOutput?.(
        "\r\n\x1b[1;32m[SIMPLE VM]\x1b[0m Stockage déverrouillé (/home de nouveau accessible en écriture).\r\n"
      );
    }
    return ok;
  }

  public async getActiveTerminalCwd(): Promise<string | null> {
    if (!this.credentials) return null;
    const raw = await this.runControlQuery(
      buildGetTerminalCwdScript(this.credentials.username),
      6000
    );
    const trimmed = raw?.trim();
    return trimmed && trimmed.startsWith("/") ? trimmed : null;
  }

  /**
   * Synchronise le répertoire courant du terminal interactif (`cd '<dirPath>'`).
   */
  public cdInTerminal(dirPath: string): void {
    if (!this.emulator || this.destroyed || this.phase !== "revealed") return;
    this.sendSerial0Utf8(`cd ${posixSingleQuote(dirPath)}\n`);
  }

  public syncTerminalSize(geometry: TerminalGeometry, force = false): void {
    const cols = Math.max(20, Math.min(300, Math.round(geometry.cols || 80)));
    const rows = Math.max(8, Math.min(120, Math.round(geometry.rows || 24)));
    this.geometry = { cols, rows };
    if (!this.emulator || this.destroyed || this.phase !== "revealed") return;

    if (
      !force &&
      this.lastSyncedGeometry &&
      this.lastSyncedGeometry.cols === cols &&
      this.lastSyncedGeometry.rows === rows
    ) {
      return;
    }

    if (this.resizeDebounceTimer) {
      clearTimeout(this.resizeDebounceTimer);
    }
    this.resizeDebounceTimer = setTimeout(() => {
      this.resizeDebounceTimer = null;
      if (!this.emulator || this.destroyed || this.phase !== "revealed") return;
      this.lastSyncedGeometry = { cols: this.geometry.cols, rows: this.geometry.rows };
      void this.sendControlScript(buildHotResizeScript(this.geometry), 8000);
    }, force ? 0 : 180);
  }

  /**
   * Met à jour le hostname à chaud dans Debian (sans fermer le terminal).
   */
  public async updateHostnameHot(
    newHostname: string,
    options?: { reloadShell?: boolean }
  ): Promise<HotUpdateResult> {
    const ok = await this.sendControlScript(
      buildHotHostnameScript(newHostname),
      20_000
    );
    if (ok) {
      if (this.credentials) {
        this.credentials.hostname = newHostname.trim();
      }
      // Recharge bash in-place (en conservant $PWD) afin que \h relise immédiatement le nouveau hostname
      if (options?.reloadShell !== false) {
        this.sendSerial0Utf8(" clear && exec bash -l\n");
      }
      return {
        ok: true,
        channel: "ttyS1",
        message: `Hostname mis à jour à chaud vers "${newHostname.trim()}".`,
      };
    }
    return {
      ok: false,
      channel: "ttyS1",
      message:
        "Le canal de contrôle /dev/ttyS1 n'a pas répondu. Vérifiez que la VM Debian est prête.",
    };
  }

  /**
   * Met à jour le mot de passe utilisateur et/ou root à chaud via `chpasswd`.
   */
  public async updatePasswordsHot(params: {
    username?: string;
    userPassword?: string;
    rootPassword?: string;
  }): Promise<HotUpdateResult> {
    const ok = await this.sendControlScript(
      buildHotPasswordScript(params),
      25_000
    );
    if (ok) {
      if (this.credentials) {
        if (params.userPassword) {
          this.credentials.userPassword = params.userPassword;
        }
        if (params.rootPassword) {
          this.credentials.rootPassword = params.rootPassword;
        }
      }
      return {
        ok: true,
        channel: "ttyS1",
        message: "Mots de passe mis à jour dans /etc/shadow via chpasswd.",
      };
    }
    return {
      ok: false,
      channel: "ttyS1",
      message: "Impossible de mettre à jour les mots de passe à chaud.",
    };
  }

  /**
   * Renomme l'utilisateur à chaud (création du nouveau compte, copie de /home,
   * préservation du hash /etc/shadow, bascule propre de la session puis nettoyage).
   */
  public async updateUsernameHot(
    oldUsername: string,
    newUsername: string
  ): Promise<HotUpdateResult> {
    const cleanOld = oldUsername.trim();
    const cleanNew = newUsername.trim();
    if (cleanOld === cleanNew) {
      return {
        ok: true,
        channel: "ttyS1",
        message: "Le nom d'utilisateur est inchangé.",
      };
    }

    const ok = await this.sendControlScript(
      buildHotUsernamePrepareScript(cleanOld, cleanNew),
      45_000
    );
    if (ok) {
      if (this.credentials) {
        this.credentials.username = cleanNew;
      }
      // Bascule immédiate et propre de la session active vers le nouvel utilisateur (sans laisser la commande à l'écran)
      this.sendSerial0Utf8(
        ` clear && exec sudo -n "$(command -v su || echo /bin/su)" - ${posixSingleQuote(cleanNew)}\n`
      );
      setTimeout(() => {
        if (!this.destroyed) {
          void this.sendControlScript(
            buildHotUsernameCleanupScript(cleanOld),
            15_000
          );
        }
      }, 4500);
      return {
        ok: true,
        channel: "ttyS1",
        message: `Utilisateur migré à chaud de "${cleanOld}" vers "${cleanNew}".`,
      };
    }
    return {
      ok: false,
      channel: "ttyS1",
      message:
        "Le renommage à chaud a échoué (nom réservé système ou VM Debian temporairement occupée — réessayez dans quelques secondes).",
    };
  }

  public async saveState(): Promise<ArrayBuffer> {
    if (!this.emulator) {
      throw new Error("Aucune instance Debian active à sauvegarder.");
    }
    return this.emulator.save_state();
  }

  /**
   * Archive /home/<username> (fichiers + .bash_history) dans une archive `.tar.gz` (ou `.tar`)
   * via le montage 9p à vitesse native JS (100% indépendant du disque système Debian).
   */
  public async exportHomeArchive(
    username: string,
    gzip = true
  ): Promise<ArrayBuffer | null> {
    if (!this.emulator || this.destroyed || this.phase !== "revealed") {
      return null;
    }
    const ext = gzip ? "tar.gz" : "tar";
    const archiveName = `.mt-export-${Date.now()}.${ext}`;
    const ok = await this.sendControlScript(
      buildExportHomeTarScript(username, archiveName, gzip),
      25_000
    );
    if (!ok || !this.emulator || this.destroyed) {
      return null;
    }
    try {
      const bytes = await this.emulator.read_file(`/${archiveName}`);
      void this.sendControlScript(buildCleanup9pFileScript(archiveName), 6_000);
      if (!bytes || bytes.byteLength === 0) return null;
      return bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength
      ) as ArrayBuffer;
    } catch {
      void this.sendControlScript(buildCleanup9pFileScript(archiveName), 6_000);
      return null;
    }
  }

  /**
   * Importe une archive `.tar.gz` (ou `.tar`) dans /home/<username> via le pont 9p + VFS Linux
   * (cohérence totale du cache noyau, permissions et propriétaire restaurés).
   */
  public async importHomeArchive(
    username: string,
    data: ArrayBuffer,
    gzip = true
  ): Promise<boolean> {
    if (!this.emulator || this.destroyed || this.phase !== "revealed") {
      return false;
    }
    const ext = gzip ? "tar.gz" : "tar";
    const archiveName = `.mt-import-${Date.now()}.${ext}`;
    try {
      await this.emulator.create_file(`/${archiveName}`, new Uint8Array(data));
    } catch {
      return false;
    }
    const ok = await this.sendControlScript(
      buildImportHomeTarScript(username, archiveName, gzip),
      30_000
    );
    if (!ok) {
      void this.sendControlScript(buildCleanup9pFileScript(archiveName), 6_000);
    }
    return ok;
  }

  /**
   * Retourne l'occupation réelle du montage /home dans Debian.
   */
  public async getHomeDiskUsage(username: string): Promise<{
    mountType: string;
    totalBytes: number;
    availBytes: number;
    homeUsedBytes: number;
  } | null> {
    const raw = await this.runControlQuery(
      buildHomeDiskUsageScript(username),
      8_000
    );
    if (!raw) return null;
    const parts = raw.trim().split("\t");
    if (parts.length < 4) return null;
    return {
      mountType: parts[0] || "9p",
      totalBytes: Number.parseInt(parts[1], 10) || 0,
      availBytes: Number.parseInt(parts[2], 10) || 0,
      homeUsedBytes: Number.parseInt(parts[3], 10) || 0,
    };
  }

  public async restoreState(stateBuffer: ArrayBuffer): Promise<void> {
    if (!this.emulator) {
      throw new Error("Aucune instance Debian active pour restaurer l'état.");
    }
    await this.emulator.restore_state(stateBuffer);
    this.phase = "revealed";
    this.setStatus("ready", "État mémoire Debian restauré.");
    this.callbacks.onReady?.();
    setTimeout(() => {
      this.emulator?.serial0_send("\x0c");
    }, 200);
  }

  public restart(): void {
    if (!this.emulator) return;
    this.hiddenStreamBuffer = "";
    this.loginSentCount = 0;
    this.beginProvisioningStateMachine(false);
    this.emulator.restart();
  }

  private clearTimers(): void {
    if (this.serial0FlushTimer) {
      clearTimeout(this.serial0FlushTimer);
      this.serial0FlushTimer = null;
    }
    if (this.probeInterval) {
      clearInterval(this.probeInterval);
      this.probeInterval = null;
    }
    if (this.revealTimeout) {
      clearTimeout(this.revealTimeout);
      this.revealTimeout = null;
    }
    if (this.provisionTimeout) {
      clearTimeout(this.provisionTimeout);
      this.provisionTimeout = null;
    }
    if (this.respawnTimeout) {
      clearTimeout(this.respawnTimeout);
      this.respawnTimeout = null;
    }
    if (this.resizeDebounceTimer) {
      clearTimeout(this.resizeDebounceTimer);
      this.resizeDebounceTimer = null;
    }
    this.lastSyncedGeometry = null;
    this.respawningShell = false;
    this.respawnBuffer = "";
    this.revealedTail = "";
    while (this.controlPendingResolvers.length > 0) {
      const pending = this.controlPendingResolvers.shift();
      if (pending) {
        clearTimeout(pending.timer);
        pending.resolve(false);
      }
    }
    for (const [, pending] of this.queryPendingResolvers) {
      clearTimeout(pending.timer);
      pending.resolve(null);
    }
    this.queryPendingResolvers.clear();
  }

  private async disposeEmulatorOnly(): Promise<void> {
    this.clearTimers();
    if (this.emulator) {
      const instance = this.emulator;
      this.emulator = null;
      try {
        await instance.destroy();
      } catch {
        // Ignore cleanup errors during fallback
      }
    }
  }

  public async destroy(): Promise<void> {
    this.destroyed = true;
    await this.disposeEmulatorOnly();
  }

  private setStatus(status: VMLifecycleStatus, detail: string): void {
    this.status = status;
    this.callbacks.onStatusChange?.(status, detail);
  }
}
