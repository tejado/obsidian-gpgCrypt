import { App, TFile, TFolder, normalizePath, setIcon } from "obsidian";

import { isEncryptableFile } from "./utils";
import FileExplorerStatusStore from "./FileExplorerStatusStore";
import { isPathInEncryptionScope } from "../settings/validators/ValidateFolderIsInSettings";
import { Settings } from "../settings/Settings";

const FILE_EXPLORER_STATUS_CLASS = "gpg-crypt-encryption-status";
type FileExplorerEncryptionStatus = "encrypted" | "decrypted" | "partial";

interface FolderStatusSummary {
	totalFiles: number;
	encryptedFiles: number;
	unknownFiles: number;
	availableFiles: number;
}

/** Renders file-explorer indicators and owns the explorer DOM observer. */
export default class FileExplorerRenderer {
	private fileExplorerMutationObserver: MutationObserver | null = null;
	private observedFileExplorerContainer: HTMLElement | null = null;
	private fileExplorerMutationRefreshTimeout: number | null = null;
	private fileExplorerRenderTimeout: number | null = null;
	private isUnloaded = false;

	/** Initializes the renderer with vault data, settings, and the status store. */
	constructor(
		private readonly app: App,
		private readonly settings: Settings,
		private readonly statusStore: FileExplorerStatusStore,
		private readonly onExplorerMutation: () => void,
	) {}

	/** Starts observing explorer changes and schedules a debounced status refresh. */
	enable(): void {
		if (!this.isUnloaded) {
			this.observeFileExplorerMutations();
		}
	}

	/** Renders the current state of all visible file and folder entries. */
	render(): void {
		if (this.isUnloaded || !this.settings.showEncryptionStatus || this.settings.encryptAll) {
			this.clearIndicators();
			return;
		}

		const entries = Array.from(document.querySelectorAll<HTMLElement>(
			".nav-file-title[data-path], .nav-folder-title[data-path]",
		));
		const supportedFiles = this.app.vault.getFiles().filter((file) => isEncryptableFile(file));
		const folderStatuses = this.buildFolderStatusSummaries(supportedFiles);
		for (const entry of entries) {
			const path = entry.dataset.path;
			if (!path) {
				continue;
			}
			this.renderEntry(entry, normalizePath(path), folderStatuses);
		}
	}

	/** Schedules a render after Obsidian has updated an explorer entry. */
	renderAfterFileExplorerUpdate(): void {
		if (this.isUnloaded || this.fileExplorerRenderTimeout !== null) {
			return;
		}

		this.fileExplorerRenderTimeout = window.setTimeout(() => {
			this.fileExplorerRenderTimeout = null;
			this.render();
		}, 0);
	}

	/** Stops observation and removes indicators while keeping the renderer reusable. */
	disable(): void {
		this.disconnectFileExplorerMutationObserver();
		this.clearIndicators();
	}

	/** Stops all renderer work permanently during plugin unload. */
	onUnload(): void {
		this.isUnloaded = true;
		this.disable();
	}

	/** Builds one aggregate status for every non-root folder in a single pass. */
	private buildFolderStatusSummaries(files: TFile[]): Map<string, FolderStatusSummary> {
		const summaries = new Map<string, FolderStatusSummary>();
		for (const file of files) {
			const state = this.statusStore.get(file.path);
			for (const folderPath of this.getParentFolderPaths(file.path)) {
				const summary = summaries.get(folderPath) ?? {
					totalFiles: 0,
					encryptedFiles: 0,
					unknownFiles: 0,
					availableFiles: 0,
				};
				summary.totalFiles += 1;
				if (!state) {
					summary.unknownFiles += 1;
				} else if (state.isEncrypted) {
					summary.encryptedFiles += 1;
					if (state.decryption !== null) {
						summary.availableFiles += 1;
					}
				}
				summaries.set(folderPath, summary);
			}
		}
		return summaries;
	}

	/** Returns all non-root parent paths for a supported file. */
	private getParentFolderPaths(filePath: string): string[] {
		const normalizedPath = normalizePath(filePath);
		const parentPaths: string[] = [];
		let separatorIndex = normalizedPath.lastIndexOf("/");
		while (separatorIndex > 0) {
			parentPaths.push(normalizedPath.slice(0, separatorIndex));
			separatorIndex = normalizedPath.lastIndexOf("/", separatorIndex - 1);
		}
		return parentPaths;
	}

	/** Renders or removes the indicator for one explorer entry. */
	private renderEntry(
		entry: HTMLElement,
		path: string,
		folderStatuses: Map<string, FolderStatusSummary>,
	): void {
		const state = this.getEncryptionStatus(path, folderStatuses);
		const existingIcon = entry.querySelector<HTMLElement>(`.${FILE_EXPLORER_STATUS_CLASS}`);
		if (state === undefined) {
			existingIcon?.remove();
			return;
		}

		const title = entry.querySelector<HTMLElement>(
			".nav-file-title-content, .nav-folder-title-content",
		) ?? entry;
		const icon = existingIcon ?? title.createSpan({ cls: FILE_EXPLORER_STATUS_CLASS });
		if (icon.parentElement !== title) {
			title.appendChild(icon);
		}

		const iconName = state === "encrypted" ? "lock" : state === "decrypted" ? "unlock" : "folder-lock";
		if (icon.dataset.icon !== iconName) {
			setIcon(icon, iconName);
			icon.dataset.icon = iconName;
		}
		icon.dataset.state = state;
		const label = state === "encrypted"
			? "Encrypted with key pair"
			: state === "decrypted"
				? "Encrypted with key pair (currently decrypted)"
				: "Partially encrypted folder";
		icon.setAttribute("aria-label", label);
		icon.setAttribute("title", label);
	}

	/** Resolves a file or folder path to its visible explorer status. */
	private getEncryptionStatus(
		path: string,
		folderStatuses: Map<string, FolderStatusSummary>,
	): FileExplorerEncryptionStatus | undefined {
		const abstractFile = this.app.vault.getAbstractFileByPath(path);
		if (abstractFile instanceof TFile) {
			return this.getFileEncryptionStatus(abstractFile);
		}
		if (!(abstractFile instanceof TFolder) || abstractFile.isRoot()) {
			return undefined;
		}

		return this.getFolderEncryptionStatus(abstractFile.path, folderStatuses.get(abstractFile.path));
	}

	/** Resolves the indicator state for one file. */
	private getFileEncryptionStatus(file: TFile): FileExplorerEncryptionStatus | undefined {
		if (!isEncryptableFile(file)) {
			return undefined;
		}

		const state = this.statusStore.get(file.path);
		if (!state?.isEncrypted) {
			return undefined;
		}
		return state.decryption === null ? "encrypted" : "decrypted";
	}

	/** Resolves the indicator state for one folder aggregate. */
	private getFolderEncryptionStatus(
		path: string,
		summary: FolderStatusSummary | undefined,
	): FileExplorerEncryptionStatus | undefined {
		if (!summary || summary.encryptedFiles === 0) {
			return undefined;
		}

		const isFullyEncrypted = summary.unknownFiles === 0 && summary.encryptedFiles === summary.totalFiles;
		const isInEncryptionScope = isPathInEncryptionScope(path, this.settings.foldersToEncrypt);
		if (!isFullyEncrypted || !isInEncryptionScope) {
			return this.settings.showPartialEncryptionStatus ? "partial" : undefined;
		}

		return summary.availableFiles === summary.encryptedFiles ? "decrypted" : "encrypted";
	}

	/** Observes only the file explorer and refreshes after batched DOM updates. */
	private observeFileExplorerMutations(): void {
		const container = document.querySelector<HTMLElement>(".nav-files-container");
		if (!container || typeof MutationObserver === "undefined") {
			this.disconnectFileExplorerMutationObserver();
			return;
		}
		if (this.fileExplorerMutationObserver && this.observedFileExplorerContainer === container) {
			return;
		}

		this.disconnectFileExplorerMutationObserver();
		this.fileExplorerMutationObserver = new MutationObserver((records) => {
			if (records.some((record) => !this.isOwnFileExplorerMutation(record))) {
				this.scheduleFileExplorerRefresh();
			}
		});
		this.observedFileExplorerContainer = container;
		this.fileExplorerMutationObserver.observe(container, { childList: true, subtree: true });
	}

	/** Debounces explorer mutations so a render burst triggers one refresh request. */
	private scheduleFileExplorerRefresh(): void {
		if (this.isUnloaded || this.fileExplorerMutationRefreshTimeout !== null) {
			return;
		}

		this.fileExplorerMutationRefreshTimeout = window.setTimeout(() => {
			this.fileExplorerMutationRefreshTimeout = null;
			this.onExplorerMutation();
		}, 50);
	}

	/** Disconnects the observer and cancels pending DOM refresh work. */
	private disconnectFileExplorerMutationObserver(): void {
		if (this.fileExplorerMutationRefreshTimeout !== null) {
			window.clearTimeout(this.fileExplorerMutationRefreshTimeout);
			this.fileExplorerMutationRefreshTimeout = null;
		}
		if (this.fileExplorerRenderTimeout !== null) {
			window.clearTimeout(this.fileExplorerRenderTimeout);
			this.fileExplorerRenderTimeout = null;
		}
		this.fileExplorerMutationObserver?.disconnect();
		this.fileExplorerMutationObserver = null;
		this.observedFileExplorerContainer = null;
	}

	/** Returns whether a DOM mutation was caused by this renderer's own icon changes. */
	private isOwnFileExplorerMutation(record: MutationRecord): boolean {
		const target = record.target.nodeType === 1 ? record.target as Element : null;
		if (target?.closest(`.${FILE_EXPLORER_STATUS_CLASS}`)) {
			return true;
		}

		const changedNodes = [...Array.from(record.addedNodes), ...Array.from(record.removedNodes)];
		return changedNodes.length > 0 && changedNodes.every((node) => {
			if (node.nodeType !== 1) {
				return false;
			}
			const element = node as Element;
			return element.matches(`.${FILE_EXPLORER_STATUS_CLASS}`) ||
				element.closest(`.${FILE_EXPLORER_STATUS_CLASS}`) !== null;
		});
	}

	/** Removes all rendered indicators from the document. */
	private clearIndicators(): void {
		document.querySelectorAll<HTMLElement>(`.${FILE_EXPLORER_STATUS_CLASS}`).forEach((icon) => icon.remove());
	}
}
