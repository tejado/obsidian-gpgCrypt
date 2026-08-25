/**
 * File explorer encryption indicators (src/common/FileExplorerStatusCoordinator.ts): lock/unlock icons for files and
 * folders, including removal when the feature is disabled.
 */
import { afterEach, describe, expect, test, vi } from "vitest";
import { MarkdownView, WorkspaceLeaf, type App } from "obsidian";
import FileExplorerStatusCoordinator from "../../src/common/FileExplorerStatusCoordinator";
import { createPluginHarness, flush, type Harness } from "../helpers/plugin-harness";
import { CIPHERTEXT_NOPASS, CIPHERTEXT_PW } from "../helpers/fixtures";

let harness: Harness | undefined;

afterEach(async () => {
	await harness?.unload();
	harness = undefined;
	document.body.replaceChildren();
});

/** Creates a file-explorer entry with the same data attributes used by Obsidian. */
function addExplorerEntry(type: "file" | "folder", path: string, name: string, parent: HTMLElement = document.body): HTMLElement {
	const entry = document.createElement("div");
	entry.className = type === "file" ? "nav-file-title" : "nav-folder-title";
	entry.dataset.path = path;

	const title = document.createElement("div");
	title.className = type === "file" ? "nav-file-title-content" : "nav-folder-title-content";
	title.textContent = name;
	entry.appendChild(title);
	parent.appendChild(entry);
	return entry;
}

describe("file explorer encryption indicators", () => {
	test("shows lock/unlock icons for files and folders", async () => {
		harness = await createPluginHarness({
			files: {
				"secret/Encrypted.md": CIPHERTEXT_NOPASS,
				"public/Plain.md": "plain\n",
				"other/Outside.md": "outside\n",
				"other/ManualEncrypted.md": CIPHERTEXT_NOPASS,
				"mixed/Encrypted.md": CIPHERTEXT_NOPASS,
				"mixed/Plain.md": "plain\n",
				"container/child/Encrypted.md": CIPHERTEXT_NOPASS,
			},
			folders: ["secret", "public", "other", "mixed", "container", "container/child"],
			settings: { showEncryptionStatus: true, foldersToEncrypt: ["secret", "public", "mixed", "container/child"] },
		});

		const encryptedFile = addExplorerEntry("file", "secret/Encrypted.md", "Encrypted.md");
		const plainFile = addExplorerEntry("file", "public/Plain.md", "Plain.md");
		const encryptedFolder = addExplorerEntry("folder", "secret", "secret");
		const plainFolder = addExplorerEntry("folder", "public", "public");
		const unrelatedFile = addExplorerEntry("file", "other/Outside.md", "Outside.md");
		const manuallyEncryptedFile = addExplorerEntry("file", "other/ManualEncrypted.md", "ManualEncrypted.md");
		const unrelatedFolder = addExplorerEntry("folder", "other", "other");
		const mixedFolder = addExplorerEntry("folder", "mixed", "mixed");
		const encryptedChildFolder = addExplorerEntry("folder", "container/child", "child");
		const parentFolder = addExplorerEntry("folder", "container", "container");
		addExplorerEntry("file", "mixed/Encrypted.md", "Encrypted.md");
		addExplorerEntry("file", "mixed/Plain.md", "Plain.md");
		addExplorerEntry("file", "container/child/Encrypted.md", "Encrypted.md");
		await harness.plugin.refreshFileExplorer();

		expect(encryptedFile.querySelector("svg.lucide-lock")).not.toBeNull();
		expect(plainFile.querySelector(".gpg-crypt-encryption-status")).toBeNull();
		expect(encryptedFolder.querySelector("svg.lucide-lock")).not.toBeNull();
		expect(plainFolder.querySelector(".gpg-crypt-encryption-status")).toBeNull();
		expect(unrelatedFile.querySelector(".gpg-crypt-encryption-status")).toBeNull();
		expect(manuallyEncryptedFile.querySelector("svg.lucide-lock")).not.toBeNull();
		expect(unrelatedFolder.querySelector(".gpg-crypt-encryption-status")).toBeNull();
		expect(mixedFolder.querySelector(".gpg-crypt-encryption-status")).toBeNull();
		expect(encryptedChildFolder.querySelector("svg.lucide-lock")).not.toBeNull();
		expect(parentFolder.querySelector(".gpg-crypt-encryption-status")).toBeNull();

		await harness.app.vault.read(harness.app.vault.getFileByPath("secret/Encrypted.md")!);
		expect(encryptedFile.querySelector("svg.lucide-unlock")).not.toBeNull();
		expect(encryptedFolder.querySelector("svg.lucide-unlock")).not.toBeNull();
	});

	test("removes the lock when an encrypted file is replaced with plaintext externally", async () => {
		harness = await createPluginHarness({
			files: { "Encrypted.md": CIPHERTEXT_NOPASS },
			settings: { showEncryptionStatus: true },
		});
		const file = harness.app.vault.getFileByPath("Encrypted.md")!;
		const entry = addExplorerEntry("file", "Encrypted.md", "Encrypted.md");
		await harness.plugin.refreshFileExplorer();
		expect(entry.querySelector("svg.lucide-lock")).not.toBeNull();

		harness.app.vault.adapter.files.set("Encrypted.md", "plaintext\n");
		await harness.app.vault.read(file);

		expect(entry.querySelector(".gpg-crypt-encryption-status")).toBeNull();
	});

	test("refreshes the status when a plaintext external change only emits modify", async () => {
		harness = await createPluginHarness({
			files: { "Encrypted.md": CIPHERTEXT_NOPASS },
			settings: { showEncryptionStatus: true },
		});
		const file = harness.app.vault.getFileByPath("Encrypted.md")!;
		const entry = addExplorerEntry("file", "Encrypted.md", "Encrypted.md");
		await harness.plugin.refreshFileExplorer();
		expect(entry.querySelector("svg.lucide-lock")).not.toBeNull();

		harness.app.vault.adapter.files.set("Encrypted.md", "plaintext\n");
		harness.app.vault.trigger("modify", file);
		await flush();

		expect(entry.querySelector(".gpg-crypt-encryption-status")).toBeNull();
	});

	test("clears an old unlock state when a new encrypted payload is read", async () => {
		harness = await createPluginHarness({
			files: { "Encrypted.md": CIPHERTEXT_NOPASS },
			settings: { showEncryptionStatus: true },
		});
		const entry = addExplorerEntry("file", "Encrypted.md", "Encrypted.md");
		await harness.plugin.refreshFileExplorer();
		await harness.app.vault.read(harness.app.vault.getFileByPath("Encrypted.md")!);
		expect(entry.querySelector("svg.lucide-unlock")).not.toBeNull();

		harness.app.vault.adapter.files.set("Encrypted.md", CIPHERTEXT_PW);
		await expect(harness.app.vault.adapter.read("Encrypted.md")).rejects.toThrow();

		expect(entry.querySelector("svg.lucide-lock")).not.toBeNull();
		expect(entry.querySelector("svg.lucide-unlock")).toBeNull();
	});

	test("does not track unsupported adapter reads", async () => {
		harness = await createPluginHarness({
			files: { "workspace.json": CIPHERTEXT_NOPASS },
			settings: { showEncryptionStatus: true },
		});

		const entry = addExplorerEntry("file", "workspace.json", "workspace.json");
		await harness.app.vault.adapter.read("workspace.json");

		expect(entry.querySelector(".gpg-crypt-encryption-status")).toBeNull();
	});

	test("ignores unsupported coordinator operations", async () => {
		harness = await createPluginHarness({
			files: { "workspace.json": CIPHERTEXT_NOPASS },
			settings: { showEncryptionStatus: true },
		});
		const unsupportedFile = harness.app.vault.getFileByPath("workspace.json")!;
		const readFile = vi.fn(async () => CIPHERTEXT_NOPASS);
		const coordinator = new FileExplorerStatusCoordinator(
			harness.app as unknown as App,
			harness.settings(),
			readFile,
			async () => true,
			() => undefined,
		);

		await coordinator.refreshFileStatus(unsupportedFile);
		coordinator.onEncryptedFileWrite(unsupportedFile.path);
		coordinator.markFileAsEncryptedAndDecrypted(unsupportedFile.path);
		coordinator.markFileAsDecrypted(unsupportedFile.path, "cache");
		coordinator.markFileAsPermanentlyDecrypted(unsupportedFile.path);

		expect(readFile).not.toHaveBeenCalled();
		coordinator.onUnload();
	});

	test("keeps a scan alive when one file cannot be read", async () => {
		harness = await createPluginHarness({
			files: {
				"Readable.md": CIPHERTEXT_NOPASS,
				"Unreadable.md": CIPHERTEXT_NOPASS,
			},
			settings: { showEncryptionStatus: true },
		});
		const readableEntry = addExplorerEntry("file", "Readable.md", "Readable.md");
		const unreadableEntry = addExplorerEntry("file", "Unreadable.md", "Unreadable.md");
		const coordinator = new FileExplorerStatusCoordinator(
			harness.app as unknown as App,
			harness.settings(),
			async (path) => {
				if (path === "Unreadable.md") {
					throw new Error("read failed");
				}
				return CIPHERTEXT_NOPASS;
			},
			async () => true,
			() => undefined,
		);

		await expect(coordinator.refreshFileExplorer()).resolves.toBeUndefined();

		expect(readableEntry.querySelector("svg.lucide-lock")).not.toBeNull();
		expect(unreadableEntry.querySelector(".gpg-crypt-encryption-status")).toBeNull();
		coordinator.onUnload();
	});

	test("removes descendant state when a folder is deleted", async () => {
		harness = await createPluginHarness({
			files: { "parent/Encrypted.md": CIPHERTEXT_NOPASS },
			folders: ["parent"],
			settings: { showEncryptionStatus: true },
		});
		const entry = addExplorerEntry("file", "parent/Encrypted.md", "Encrypted.md");
		await harness.plugin.refreshFileExplorer();
		expect(entry.querySelector("svg.lucide-lock")).not.toBeNull();

		harness.app.vault.trigger("delete", harness.app.vault.getFolderByPath("parent")!);
		harness.app.vault.adapter.files.set("parent/Encrypted.md", "plaintext\n");
		await harness.plugin.refreshFileExplorer();

		expect(entry.querySelector(".gpg-crypt-encryption-status")).toBeNull();
	});

	test("removes the unlock state when the note is no longer open", async () => {
		harness = await createPluginHarness({
			files: { "Encrypted.md": CIPHERTEXT_NOPASS },
			settings: { showEncryptionStatus: true },
		});
		const file = harness.app.vault.getFileByPath("Encrypted.md")!;
		const entry = addExplorerEntry("file", "Encrypted.md", "Encrypted.md");
		await harness.plugin.refreshFileExplorer();
		await harness.app.vault.read(file);
		expect(entry.querySelector("svg.lucide-unlock")).not.toBeNull();

		const leaf = new WorkspaceLeaf();
		const view = new MarkdownView(leaf);
		view.file = file;
		leaf.view = view;
		const leaves = vi.spyOn(harness.app.workspace, "getLeavesOfType").mockReturnValue([leaf]);
		harness.app.workspace.trigger("layout-change");
		await flush();
		expect(entry.querySelector("svg.lucide-unlock")).not.toBeNull();

		leaves.mockReturnValue([]);
		harness.app.workspace.trigger("layout-change");
		await flush();

		expect(entry.querySelector("svg.lucide-unlock")).toBeNull();
		expect(entry.querySelector("svg.lucide-lock")).not.toBeNull();
	});

	test("removes the unlock state when the decryption cache expires", async () => {
		harness = await createPluginHarness({
			files: { "Encrypted.md": CIPHERTEXT_NOPASS },
			settings: { showEncryptionStatus: true, backendWrapper: { cache: false } },
		});
		const file = harness.app.vault.getFileByPath("Encrypted.md")!;
		const entry = addExplorerEntry("file", "Encrypted.md", "Encrypted.md");
		await harness.plugin.refreshFileExplorer();
		await harness.app.vault.read(file);
		expect(entry.querySelector("svg.lucide-unlock")).not.toBeNull();

		await flush(550);

		expect(entry.querySelector("svg.lucide-unlock")).toBeNull();
		expect(entry.querySelector("svg.lucide-lock")).not.toBeNull();
	});

	test("moves known encryption state during a rename without a competing scan", async () => {
		harness = await createPluginHarness({
			files: { "Encrypted.md": CIPHERTEXT_NOPASS },
			settings: { showEncryptionStatus: true },
		});
		const entry = addExplorerEntry("file", "Encrypted.md", "Encrypted.md");
		await harness.plugin.refreshFileExplorer();
		expect(entry.querySelector("svg.lucide-lock")).not.toBeNull();
		const refreshSpy = vi.spyOn(harness.plugin, "refreshFileExplorer");

		await harness.app.vault.rename(harness.app.vault.getFileByPath("Encrypted.md")!, "Renamed.md");
		entry.dataset.path = "Renamed.md";
		entry.querySelector<HTMLElement>(".nav-file-title-content")!.textContent = "Renamed.md";
		await flush();

		expect(refreshSpy).not.toHaveBeenCalled();
		expect(entry.querySelector("svg.lucide-lock")).not.toBeNull();
	});

	test("rescans after a folder rename even when some descendant state is already known", async () => {
		harness = await createPluginHarness({
			files: {
				"old/Known.md": CIPHERTEXT_NOPASS,
				"old/Unknown.md": CIPHERTEXT_NOPASS,
			},
			folders: ["old"],
			settings: { showEncryptionStatus: true },
			load: false,
		});
		await harness.plugin.onload();
		await harness.app.vault.adapter.read("old/Known.md");

		const refreshSpy = vi.spyOn(harness.plugin, "refreshFileExplorer");
		harness.app.vault.trigger("rename", harness.app.vault.getFolderByPath("old")!, "old");

		expect(refreshSpy).toHaveBeenCalledTimes(1);
	});

	test("does not rerender when an adapter read reports the unchanged status", async () => {
		harness = await createPluginHarness({
			files: { "Encrypted.md": CIPHERTEXT_NOPASS },
			settings: { showEncryptionStatus: true },
		});
		const coordinator = new FileExplorerStatusCoordinator(
			harness.app as unknown as App,
			harness.settings(),
			async () => CIPHERTEXT_NOPASS,
			async () => true,
			() => undefined,
		);
		const getFilesSpy = vi.spyOn(harness.app.vault, "getFiles");

		coordinator.onFileRead("Encrypted.md", true);
		coordinator.onFileRead("Encrypted.md", true);

		expect(getFilesSpy).toHaveBeenCalledTimes(1);
		coordinator.onUnload();
	});

	test("limits concurrent status reads during the initial scan", async () => {
		const files = Object.fromEntries(
			Array.from({ length: 20 }, (_, index) => [`note-${index}.md`, CIPHERTEXT_NOPASS]),
		);
		harness = await createPluginHarness({
			files,
			settings: { showEncryptionStatus: true },
			load: false,
		});
		await harness.plugin.onload();

		let activeReads = 0;
		let maxActiveReads = 0;
		const coordinator = new FileExplorerStatusCoordinator(
			harness.app as unknown as App,
			harness.settings(),
			async () => {
				activeReads += 1;
				maxActiveReads = Math.max(maxActiveReads, activeReads);
				await new Promise<void>((resolve) => setTimeout(resolve, 0));
				activeReads -= 1;
				return CIPHERTEXT_NOPASS;
			},
			async () => true,
			() => undefined,
		);

		await coordinator.refreshFileExplorer();

		expect(maxActiveReads).toBeGreaterThan(1);
		expect(maxActiveReads).toBeLessThanOrEqual(8);
		coordinator.onUnload();
	});

	test("removes indicators when encrypt all notes is enabled", async () => {
		harness = await createPluginHarness({
			files: { "Encrypted.md": CIPHERTEXT_NOPASS },
			settings: { showEncryptionStatus: true },
		});
		const encryptedFile = addExplorerEntry("file", "Encrypted.md", "Encrypted.md");
		await harness.plugin.refreshFileExplorer();
		expect(encryptedFile.querySelector(".gpg-crypt-encryption-status")).not.toBeNull();

		harness.settings().encryptAll = true;
		await harness.plugin.refreshFileExplorer();

		expect(encryptedFile.querySelector(".gpg-crypt-encryption-status")).toBeNull();
	});

	test("rescans statuses after the explorer option is re-enabled", async () => {
		harness = await createPluginHarness({
			files: { "Encrypted.md": CIPHERTEXT_NOPASS },
			settings: { showEncryptionStatus: true },
		});
		const entry = addExplorerEntry("file", "Encrypted.md", "Encrypted.md");
		await harness.plugin.refreshFileExplorer();
		expect(entry.querySelector("svg.lucide-lock")).not.toBeNull();

		harness.settings().showEncryptionStatus = false;
		await harness.plugin.refreshFileExplorer();
		harness.app.vault.adapter.files.set("Encrypted.md", "plaintext\n");
		harness.settings().showEncryptionStatus = true;
		await harness.plugin.refreshFileExplorer();

		expect(entry.querySelector(".gpg-crypt-encryption-status")).toBeNull();
	});

	test("marks a partially encrypted parent folder with a folder lock when enabled", async () => {
		harness = await createPluginHarness({
			files: {
				"parent/Encrypted.md": CIPHERTEXT_NOPASS,
				"parent/Plain.md": "plain\n",
			},
			folders: ["parent"],
			settings: { showEncryptionStatus: true, showPartialEncryptionStatus: true },
		});
		const parentFolder = addExplorerEntry("folder", "parent", "parent");
		const rootFolder = addExplorerEntry("folder", "/", "Vault");
		await harness.plugin.refreshFileExplorer();

		expect(parentFolder.querySelector("svg.lucide-folder-lock")).not.toBeNull();
		expect(rootFolder.querySelector(".gpg-crypt-encryption-status")).toBeNull();
	});

	test("marks an unconfigured parent with exclusively encrypted descendants", async () => {
		harness = await createPluginHarness({
			files: { "encrypted-parent/child/Encrypted.md": CIPHERTEXT_NOPASS },
			folders: ["encrypted-parent", "encrypted-parent/child"],
			settings: { showEncryptionStatus: true, showPartialEncryptionStatus: true },
		});
		const parentFolder = addExplorerEntry("folder", "encrypted-parent", "encrypted-parent");
		await harness.plugin.refreshFileExplorer();

		expect(parentFolder.querySelector("svg.lucide-folder-lock")).not.toBeNull();
	});

	test("propagates partial encryption to every non-root ancestor", async () => {
		harness = await createPluginHarness({
			files: { "grandparent/parent/child/Encrypted.md": CIPHERTEXT_NOPASS },
			folders: ["grandparent", "grandparent/parent", "grandparent/parent/child"],
			settings: { showEncryptionStatus: true, showPartialEncryptionStatus: true },
		});
		const grandparentFolder = addExplorerEntry("folder", "grandparent", "grandparent");
		const parentFolder = addExplorerEntry("folder", "grandparent/parent", "parent");

		await harness.plugin.refreshFileExplorer();

		expect(grandparentFolder.querySelector("svg.lucide-folder-lock")).not.toBeNull();
		expect(parentFolder.querySelector("svg.lucide-folder-lock")).not.toBeNull();
	});

	test("keeps the folder lock when only some fully encrypted notes are decrypted", async () => {
		harness = await createPluginHarness({
			files: {
				"secret/First.md": CIPHERTEXT_NOPASS,
				"secret/Second.md": CIPHERTEXT_NOPASS,
			},
			folders: ["secret"],
			settings: { showEncryptionStatus: true, foldersToEncrypt: ["secret"] },
		});
		const folder = addExplorerEntry("folder", "secret", "secret");
		await harness.plugin.refreshFileExplorer();
		await harness.app.vault.read(harness.app.vault.getFileByPath("secret/First.md")!);

		expect(folder.querySelector("svg.lucide-lock")).not.toBeNull();
	});

	test("rescans files added while an explorer scan is active", async () => {
		harness = await createPluginHarness({
			files: { "initial/Encrypted.md": CIPHERTEXT_NOPASS },
			folders: ["initial"],
			settings: { showEncryptionStatus: true },
			load: false,
		});
		const adapter = harness.app.vault.adapter;
		const originalRead = adapter.read;
		let releaseRead!: () => void;
		const readGate = new Promise<void>((resolve) => {
			releaseRead = resolve;
		});
		let readStarted!: () => void;
		const firstReadStarted = new Promise<void>((resolve) => {
			readStarted = resolve;
		});
		adapter.read = async (path) => {
			readStarted();
			await readGate;
			return originalRead(path);
		};

		await harness.plugin.onload();
		const layoutReady = harness.app.workspace.setLayoutReady__();
		await firstReadStarted;
		adapter.files.set("added/Encrypted.md", CIPHERTEXT_NOPASS);
		harness.app.vault.indexFile__("added/Encrypted.md");
		const addedFile = addExplorerEntry("file", "added/Encrypted.md", "Encrypted.md");
		const pendingRefresh = harness.plugin.refreshFileExplorer();

		releaseRead();
		await pendingRefresh;
		await layoutReady;

		expect(addedFile.querySelector("svg.lucide-lock")).not.toBeNull();
	});

	test("ignores an obsolete status read that finishes after a newer read", async () => {
		harness = await createPluginHarness({
			files: { "Encrypted.md": CIPHERTEXT_NOPASS },
			settings: { showEncryptionStatus: true },
		});
		const file = harness.app.vault.getFileByPath("Encrypted.md")!;
		const entry = addExplorerEntry("file", "Encrypted.md", "Encrypted.md");
		let releaseFirstRead!: () => void;
		let firstReadStarted!: () => void;
		const firstReadGate = new Promise<void>((resolve) => {
			releaseFirstRead = resolve;
		});
		const firstReadStartedPromise = new Promise<void>((resolve) => {
			firstReadStarted = resolve;
		});
		let readCount = 0;
		const coordinator = new FileExplorerStatusCoordinator(
			harness.app as unknown as App,
			harness.settings(),
			async () => {
				readCount += 1;
				if (readCount === 1) {
					firstReadStarted();
					await firstReadGate;
					return "encrypted";
				}
				return "plaintext";
			},
			async (content) => content === "encrypted",
			() => undefined,
		);

		const firstRefresh = coordinator.refreshFileStatus(file);
		await firstReadStartedPromise;
		await coordinator.refreshFileStatus(file);
		releaseFirstRead();
		await firstRefresh;
		coordinator.render();

		expect(entry.querySelector(".gpg-crypt-encryption-status")).toBeNull();
	});

	test("does not refresh for mutations outside the file explorer", async () => {
		harness = await createPluginHarness({
			files: { "Encrypted.md": CIPHERTEXT_NOPASS },
			settings: { showEncryptionStatus: true },
		});
		const explorer = document.createElement("div");
		explorer.className = "nav-files-container";
		document.body.appendChild(explorer);
		addExplorerEntry("file", "Encrypted.md", "Encrypted.md", explorer);
		await harness.plugin.refreshFileExplorer();
		await flush(75);

		const refreshSpy = vi.spyOn(harness.plugin, "refreshFileExplorer");
		document.body.appendChild(document.createElement("div"));
		await flush(75);

		expect(refreshSpy).not.toHaveBeenCalled();
	});

	test("does not rescan after inserting its own indicators", async () => {
		harness = await createPluginHarness({
			files: { "Encrypted.md": CIPHERTEXT_NOPASS },
			settings: { showEncryptionStatus: true },
		});
		const explorer = document.createElement("div");
		explorer.className = "nav-files-container";
		document.body.appendChild(explorer);
		addExplorerEntry("file", "Encrypted.md", "Encrypted.md", explorer);

		await harness.plugin.refreshFileExplorer();
		await flush(75);
		expect(explorer.querySelector("svg.lucide-lock")).not.toBeNull();
	});

	test("does not render indicators after unloading during a scan", async () => {
		harness = await createPluginHarness({
			files: { "Encrypted.md": CIPHERTEXT_NOPASS },
			settings: { showEncryptionStatus: true },
			load: false,
		});
		const adapter = harness.app.vault.adapter;
		const originalRead = adapter.read;
		let releaseRead!: () => void;
		const readGate = new Promise<void>((resolve) => {
			releaseRead = resolve;
		});
		let readStarted!: () => void;
		const firstReadStarted = new Promise<void>((resolve) => {
			readStarted = resolve;
		});
		adapter.read = async (path) => {
			readStarted();
			await readGate;
			return originalRead(path);
		};

		await harness.plugin.onload();
		const layoutReady = harness.app.workspace.setLayoutReady__();
		await firstReadStarted;
		const entry = addExplorerEntry("file", "Encrypted.md", "Encrypted.md");
		const pendingRefresh = harness.plugin.refreshFileExplorer();
		await harness.plugin.onunload();
		harness = undefined;

		releaseRead();
		await pendingRefresh;
		await layoutReady;

		expect(entry.querySelector(".gpg-crypt-encryption-status")).toBeNull();
	});
});
