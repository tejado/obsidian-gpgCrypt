import { App, MarkdownView, TFile, normalizePath } from "obsidian";

import { isEncryptableFile, isPathOrDescendant, _log } from "./utils";
import FileExplorerRenderer from "./FileExplorerRenderer";
import FileExplorerStatusStore from "./FileExplorerStatusStore";
import { Settings } from "../settings/Settings";

type ReadFile = (path: string) => Promise<string>;
type DetectEncryption = (content: string) => Promise<boolean>;
type StatusDiscovered = (path: string, isEncrypted: boolean) => void;

// Bound startup I/O and GPG detection so large vaults do not flood the adapter.
const FILE_STATUS_SCAN_CONCURRENCY = 8;

/** Coordinates file-explorer status state, filesystem reads, and lifecycle events. */
export default class FileExplorerStatusCoordinator {
	private readonly statusStore = new FileExplorerStatusStore();
	private readonly renderer: FileExplorerRenderer;

	private fileExplorerRefreshPromise: Promise<void> | null = null;
	private fileExplorerRefreshRequested = false;
	private fileExplorerIsUnloaded = false;
	private statusGeneration = 0;
	private readonly statusRequestVersions = new Map<string, number>();

	/** Initializes the coordinator and connects the status renderer to explorer mutations. */
	constructor(
		private readonly app: App,
		private readonly settings: Settings,
		private readonly readFile: ReadFile,
		private readonly detectEncryption: DetectEncryption,
		private readonly onStatusDiscovered: StatusDiscovered,
	) {
		this.renderer = new FileExplorerRenderer(
			app,
			settings,
			this.statusStore,
			() => void this.refreshFileExplorer(),
		);
	}

	/** Refreshes indicators and repeats the scan when changes arrive during it. */
	async refreshFileExplorer(): Promise<void> {
		if (this.fileExplorerIsUnloaded) {
			return;
		}

		if (!this.settings.showEncryptionStatus || this.settings.encryptAll) {
			this.fileExplorerRefreshRequested = false;
			this.statusGeneration += 1;
			this.statusRequestVersions.clear();
			this.statusStore.clear();
			this.renderer.disable();
			return;
		}

		this.renderer.enable();
		if (this.fileExplorerRefreshPromise) {
			this.fileExplorerRefreshRequested = true;
			return this.fileExplorerRefreshPromise;
		}

		this.fileExplorerRefreshPromise = this.runFileExplorerRefresh();
		return this.fileExplorerRefreshPromise;
	}

	/** Renders the current state of all visible file-explorer entries. */
	render(): void {
		this.renderer.render();
	}

	/** Renders after Obsidian has updated the explorer entry following a rename. */
	renderAfterFileExplorerUpdate(): void {
		this.renderer.renderAfterFileExplorerUpdate();
	}

	/** Records the current state observed by an adapter read. */
	onFileRead(path: string, isEncrypted: boolean): void {
		if (!this.settings.showEncryptionStatus || this.settings.encryptAll) {
			return;
		}

		const file = this.app.vault.getAbstractFileByPath(normalizePath(path));
		if (!(file instanceof TFile) || !isEncryptableFile(file)) {
			return;
		}

		this.invalidateStatusRequests(file.path);
		if (this.statusStore.setDiskStatus(file.path, isEncrypted)) {
			this.renderer.render();
		}
	}

	/** Re-detects a modified file when Obsidian does not perform a follow-up adapter read. */
	async refreshFileStatus(file: TFile): Promise<void> {
		const path = normalizePath(file.path);
		if (!this.isSupportedPath(path)) {
			return;
		}

		const requestVersion = this.beginStatusRequest(path);
		await this.detectAndStoreFileStatus(path, requestVersion, this.statusGeneration, true);
	}

	/** Records encrypted adapter output and removes stale decrypted availability. */
	onEncryptedFileWrite(path: string): void {
		const normalizedPath = normalizePath(path);
		if (!this.isSupportedPath(normalizedPath)) {
			return;
		}

		this.invalidateStatusRequests(normalizedPath);
		this.statusStore.setDiskStatus(normalizedPath, true);
		this.renderer.render();
	}

	/** Marks ciphertext as available in memory after an internal encryption operation. */
	markFileAsEncryptedAndDecrypted(path: string): void {
		const normalizedPath = normalizePath(path);
		if (!this.isSupportedPath(normalizedPath)) {
			return;
		}

		this.invalidateStatusRequests(normalizedPath);
		this.statusStore.markEncryptedAndDecrypted(normalizedPath);
		this.renderer.render();
	}

	/** Marks a file as permanently decrypted and removes its explorer indicator. */
	markFileAsPermanentlyDecrypted(path: string): void {
		const normalizedPath = normalizePath(path);
		if (!this.isSupportedPath(normalizedPath)) {
			return;
		}

		this.invalidateStatusRequests(normalizedPath);
		this.statusStore.markPermanentlyDecrypted(normalizedPath);
		this.renderer.render();
	}

	/** Marks an encrypted file as decrypted and associates it with its cache entry. */
	markFileAsDecrypted(path: string, cacheKey: string): void {
		const normalizedPath = normalizePath(path);
		if (!this.isSupportedPath(normalizedPath)) {
			return;
		}

		this.invalidateStatusRequests(normalizedPath);
		this.statusStore.markDecrypted(normalizedPath, cacheKey);
		this.renderer.render();
	}

	/** Removes decrypted states belonging to an expired decryption cache entry. */
	clearDecryptedFileStatusesForCache(cacheKey: string): void {
		if (this.statusStore.clearDecryptedForCache(cacheKey)) {
			this.renderer.render();
		}
	}

	/** Removes all explorer state associated with a deleted vault file or folder. */
	onFileDeleted(path: string): void {
		this.invalidateStatusRequests(path);
		this.statusStore.deletePath(path);
		this.removeStatusRequests(path);
		this.renderer.render();
	}

	/** Moves known explorer state during a file or folder rename. */
	handleFileRenamed(oldPath: string, newPath: string): boolean {
		this.invalidateStatusRequests(oldPath);
		this.invalidateStatusRequests(newPath);
		const moved = this.statusStore.movePath(oldPath, newPath);
		this.removeStatusRequests(oldPath);
		this.renderer.render();
		return moved;
	}

	/** Removes decrypted indicators for encrypted notes no longer open in a markdown leaf. */
	reconcileDecryptedFileStatus(): void {
		const openPaths = new Set<string>();
		for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
			if (leaf.view instanceof MarkdownView && leaf.view.file) {
				openPaths.add(leaf.view.file.path);
			}
		}

		if (this.statusStore.reconcileOpenFiles(openPaths)) {
			this.renderer.render();
		}
	}

	/** Stops observers and prevents pending work from rendering after plugin unload. */
	onUnload(): void {
		this.fileExplorerIsUnloaded = true;
		this.fileExplorerRefreshRequested = false;
		this.statusGeneration += 1;
		this.statusRequestVersions.clear();
		this.renderer.onUnload();
		this.statusStore.clear();
	}

	/** Runs one or more scans and renders only while the utility is active. */
	private async runFileExplorerRefresh(): Promise<void> {
		try {
			do {
				this.fileExplorerRefreshRequested = false;
				await this.scanFileEncryptionStatuses();
			} while (
				this.fileExplorerRefreshRequested &&
				!this.fileExplorerIsUnloaded &&
				this.settings.showEncryptionStatus &&
				!this.settings.encryptAll
			);

			if (!this.fileExplorerIsUnloaded && this.settings.showEncryptionStatus && !this.settings.encryptAll) {
				this.renderer.render();
			}
		} finally {
			this.fileExplorerRefreshPromise = null;
		}
	}

	/** Scans supported files whose current on-disk state has not yet been determined. */
	private async scanFileEncryptionStatuses(): Promise<void> {
		const scanGeneration = this.statusGeneration;
		const files = this.app.vault.getFiles()
			.filter((file) => isEncryptableFile(file))
			.sort((left, right) => left.path.localeCompare(right.path));

		const filesToScan = files
			.filter((file) => !this.statusStore.has(file.path))
			.map((file) => ({ path: file.path, requestVersion: this.beginStatusRequest(file.path) }));
		let nextFileIndex = 0;
		const workerCount = Math.min(FILE_STATUS_SCAN_CONCURRENCY, filesToScan.length);

		const scanWorker = async (): Promise<void> => {
			while (nextFileIndex < filesToScan.length) {
				const file = filesToScan[nextFileIndex++];
				await this.detectAndStoreFileStatus(file.path, file.requestVersion, scanGeneration, false);
			}
		};

		await Promise.all(Array.from({ length: workerCount }, () => scanWorker()));
	}

	/** Reads, detects, and stores one file status if its request is still current. */
	private async detectAndStoreFileStatus(
		path: string,
		requestVersion: number,
		scanGeneration: number,
		render: boolean,
	): Promise<void> {
		try {
			const content = await this.readFile(path);
			const isEncrypted = await this.detectEncryption(content);
			if (!this.isCurrentStatusRequest(path, requestVersion, scanGeneration) || !this.isSupportedPath(path)) {
				return;
			}

			this.statusStore.setDiskStatus(path, isEncrypted);
			this.onStatusDiscovered(path, isEncrypted);
			if (render) {
				this.renderer.render();
			}
		} catch (error) {
			_log(`Could not determine encryption status for ${path}:`, error);
		}
	}

	/** Returns whether a path points to an indexed Markdown or GPG file. */
	private isSupportedPath(path: string): boolean {
		const file = this.app.vault.getAbstractFileByPath(normalizePath(path));
		return file instanceof TFile && isEncryptableFile(file);
	}

	/** Starts a new request generation for one path. */
	private beginStatusRequest(path: string): number {
		const normalizedPath = normalizePath(path);
		const version = (this.statusRequestVersions.get(normalizedPath) ?? 0) + 1;
		this.statusRequestVersions.set(normalizedPath, version);
		return version;
	}

	/** Invalidates pending status reads for a file or complete folder subtree. */
	private invalidateStatusRequests(path: string): void {
		for (const [knownPath, version] of this.statusRequestVersions) {
			if (isPathOrDescendant(knownPath, path)) {
				this.statusRequestVersions.set(knownPath, version + 1);
			}
		}
	}

	/** Removes request generations for paths that no longer exist. */
	private removeStatusRequests(path: string): void {
		for (const knownPath of this.statusRequestVersions.keys()) {
			if (isPathOrDescendant(knownPath, path)) {
				this.statusRequestVersions.delete(knownPath);
			}
		}
	}

	/** Checks that a status read still belongs to the current file lifecycle. */
	private isCurrentStatusRequest(path: string, requestVersion: number, scanGeneration: number): boolean {
		return !this.fileExplorerIsUnloaded &&
			scanGeneration === this.statusGeneration &&
			this.statusRequestVersions.get(path) === requestVersion;
	}
}
