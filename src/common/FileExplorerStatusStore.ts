import { normalizePath } from "obsidian";

import {
	deletePathPrefixedEntries,
	movePathPrefixedEntries,
} from "./utils";

/** Describes why plaintext for an encrypted file is currently available to Obsidian. */
export type DecryptionAvailability =
	| { kind: "manual" }
	| { kind: "cache"; cacheKey: string }
	| null;

/** Stores the current on-disk and in-memory encryption state for explorer paths. */
export interface FileEncryptionState {
	readonly isEncrypted: boolean;
	readonly decryption: DecryptionAvailability;
}

/** Owns file-explorer status state without knowing about the DOM or filesystem reads. */
export default class FileExplorerStatusStore {
	private readonly states = new Map<string, FileEncryptionState>();

	/** Returns the known state for a normalized vault path. */
	get(path: string): FileEncryptionState | undefined {
		return this.states.get(normalizePath(path));
	}

	/** Returns whether a path already has a known status. */
	has(path: string): boolean {
		return this.states.has(normalizePath(path));
	}

	/** Records disk status and reports whether the visible state changed. */
	setDiskStatus(path: string, isEncrypted: boolean): boolean {
		const normalizedPath = normalizePath(path);
		const previousState = this.states.get(normalizedPath);
		const changed = previousState?.isEncrypted !== isEncrypted || previousState?.decryption !== null;
		this.states.set(normalizedPath, { isEncrypted, decryption: null });
		return changed;
	}

	/** Marks ciphertext as available in memory after an internal encryption operation. */
	markEncryptedAndDecrypted(path: string): void {
		this.states.set(normalizePath(path), {
			isEncrypted: true,
			decryption: { kind: "manual" },
		});
	}

	/** Marks a file as permanently decrypted on disk. */
	markPermanentlyDecrypted(path: string): void {
		this.states.set(normalizePath(path), { isEncrypted: false, decryption: null });
	}

	/** Marks an encrypted file as available through a specific decryption cache entry. */
	markDecrypted(path: string, cacheKey: string): void {
		const normalizedPath = normalizePath(path);
		const state = this.states.get(normalizedPath);
		if (!state?.isEncrypted) {
			return;
		}

		this.states.set(normalizedPath, {
			...state,
			decryption: { kind: "cache", cacheKey },
		});
	}

	/** Removes availability markers associated with an expired cache entry. */
	clearDecryptedForCache(cacheKey: string): boolean {
		let changed = false;
		for (const [path, state] of this.states) {
			if (state.decryption?.kind !== "cache" || state.decryption.cacheKey !== cacheKey) {
				continue;
			}

			this.states.set(path, { ...state, decryption: null });
			changed = true;
		}
		return changed;
	}

	/** Removes a file, folder, or complete folder subtree from the state store. */
	deletePath(path: string): boolean {
		return deletePathPrefixedEntries(this.states, path);
	}

	/** Moves a file, folder, or complete folder subtree and reports whether anything was moved. */
	movePath(oldPath: string, newPath: string): boolean {
		return movePathPrefixedEntries(this.states, oldPath, newPath);
	}

	/** Clears availability for encrypted notes that are no longer open. */
	reconcileOpenFiles(openPaths: Iterable<string>): boolean {
		const openPathSet = new Set([...openPaths].map((path) => normalizePath(path)));
		let changed = false;
		for (const [path, state] of this.states) {
			if (state.decryption === null || openPathSet.has(path)) {
				continue;
			}

			this.states.set(path, { ...state, decryption: null });
			changed = true;
		}
		return changed;
	}

	/** Removes all cached statuses when the explorer feature is disabled or unloaded. */
	clear(): void {
		this.states.clear();
	}
}
