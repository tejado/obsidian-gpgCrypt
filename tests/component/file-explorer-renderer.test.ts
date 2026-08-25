import { afterEach, describe, expect, test, vi } from "vitest";
import { type App } from "obsidian";
import FileExplorerRenderer from "../../src/common/FileExplorerRenderer";
import FileExplorerStatusStore from "../../src/common/FileExplorerStatusStore";
import { CIPHERTEXT_NOPASS } from "../helpers/fixtures";
import { createPluginHarness, flush, type Harness } from "../helpers/plugin-harness";

let harness: Harness | undefined;
let renderer: FileExplorerRenderer | undefined;

afterEach(async () => {
	renderer?.onUnload();
	await harness?.unload();
	renderer = undefined;
	harness = undefined;
	document.body.replaceChildren();
});

/** Adds an explorer-like file or folder entry to the test document. */
function addExplorerEntry(
	type: "file" | "folder",
	path: string,
	name: string,
	parent: HTMLElement = document.body,
	withTitle = true,
): HTMLElement {
	const entry = document.createElement("div");
	entry.className = type === "file" ? "nav-file-title" : "nav-folder-title";
	entry.dataset.path = path;
	if (withTitle) {
		const title = document.createElement("div");
		title.className = type === "file" ? "nav-file-title-content" : "nav-folder-title-content";
		title.textContent = name;
		entry.appendChild(title);
	}
	parent.appendChild(entry);
	return entry;
}

/** Creates a renderer with a real fake vault and an isolated status store. */
async function createRenderer(options: {
	files: Record<string, string>;
	folders?: string[];
	showPartialEncryptionStatus?: boolean;
}): Promise<{ store: FileExplorerStatusStore; onMutation: ReturnType<typeof vi.fn> }> {
	harness = await createPluginHarness({
		files: options.files,
		folders: options.folders,
		settings: {
			showEncryptionStatus: true,
			showPartialEncryptionStatus: options.showPartialEncryptionStatus ?? false,
		},
	});
	const store = new FileExplorerStatusStore();
	const onMutation = vi.fn();
	renderer = new FileExplorerRenderer(
		harness.app as unknown as App,
		harness.settings(),
		store,
		onMutation,
	);
	return { store, onMutation };
}

describe("FileExplorerRenderer", () => {
	test("renders lock, unlock, and no icon for the corresponding file states", async () => {
		const { store } = await createRenderer({
			files: {
				"Encrypted.md": CIPHERTEXT_NOPASS,
				"Available.md": CIPHERTEXT_NOPASS,
				"Plain.md": "plain\n",
				"Unsupported.txt": "plain\n",
			},
		});
		const encrypted = addExplorerEntry("file", "Encrypted.md", "Encrypted.md");
		const available = addExplorerEntry("file", "Available.md", "Available.md");
		const plain = addExplorerEntry("file", "Plain.md", "Plain.md");
		const unsupported = addExplorerEntry("file", "Unsupported.txt", "Unsupported.txt");
		const missingPath = addExplorerEntry("file", "", "Missing path");
		store.setDiskStatus("Encrypted.md", true);
		store.setDiskStatus("Available.md", true);
		store.markEncryptedAndDecrypted("Available.md");
		store.setDiskStatus("Plain.md", false);

		renderer!.render();

		expect(encrypted.querySelector("svg.lucide-lock")).not.toBeNull();
		expect(available.querySelector("svg.lucide-unlock")).not.toBeNull();
		expect(plain.querySelector(".gpg-crypt-encryption-status")).toBeNull();
		expect(unsupported.querySelector(".gpg-crypt-encryption-status")).toBeNull();
		expect(missingPath.querySelector(".gpg-crypt-encryption-status")).toBeNull();
	});

	test("updates an existing icon and supports entries without a title element", async () => {
		const { store } = await createRenderer({
			files: {
				"Encrypted.md": CIPHERTEXT_NOPASS,
				"Moved.md": CIPHERTEXT_NOPASS,
			},
		});
		const entry = addExplorerEntry("file", "Encrypted.md", "Encrypted.md", document.body, false);
		const movedEntry = addExplorerEntry("file", "Moved.md", "Moved.md");
		const staleIcon = document.createElement("span");
		staleIcon.className = "gpg-crypt-encryption-status";
		staleIcon.dataset.icon = "unlock";
		entry.appendChild(staleIcon);
		const movedIcon = document.createElement("span");
		movedIcon.className = "gpg-crypt-encryption-status";
		movedEntry.appendChild(movedIcon);
		store.setDiskStatus("Encrypted.md", true);
		store.setDiskStatus("Moved.md", true);

		renderer!.render();

		expect(staleIcon.parentElement).toBe(entry);
		expect(staleIcon.querySelector("svg.lucide-lock")).not.toBeNull();
		expect(staleIcon.getAttribute("aria-label")).toBe("Encrypted with key pair");
		expect(movedIcon.parentElement).toBe(movedEntry.querySelector(".nav-file-title-content"));

		store.setDiskStatus("Encrypted.md", false);
		renderer!.render();
		expect(entry.querySelector(".gpg-crypt-encryption-status")).toBeNull();
	});

	test("renders complete, partial, and inherited folder states", async () => {
		const { store } = await createRenderer({
			files: {
				"secret/First.md": CIPHERTEXT_NOPASS,
				"secret/Second.md": CIPHERTEXT_NOPASS,
				"mixed/Encrypted.md": CIPHERTEXT_NOPASS,
				"mixed/Plain.md": "plain\n",
				"outside/Encrypted.md": CIPHERTEXT_NOPASS,
				"unknown/Encrypted.md": CIPHERTEXT_NOPASS,
				"unknown/Plain.md": "plain\n",
			},
			folders: ["secret", "mixed", "outside", "unknown", "ancestor"],
			showPartialEncryptionStatus: true,
		});
		const secret = addExplorerEntry("folder", "secret", "secret");
		const mixed = addExplorerEntry("folder", "mixed", "mixed");
		const outside = addExplorerEntry("folder", "outside", "outside");
		const unknown = addExplorerEntry("folder", "unknown", "unknown");
		const ancestor = addExplorerEntry("folder", "ancestor", "ancestor");
		const root = addExplorerEntry("folder", "/", "Vault");

		store.setDiskStatus("secret/First.md", true);
		store.setDiskStatus("secret/Second.md", true);
		store.setDiskStatus("mixed/Encrypted.md", true);
		store.setDiskStatus("mixed/Plain.md", false);
		store.setDiskStatus("outside/Encrypted.md", true);
		store.setDiskStatus("unknown/Encrypted.md", true);
		harness!.settings().foldersToEncrypt = ["secret"];

		renderer!.render();

		expect(secret.querySelector("svg.lucide-lock")).not.toBeNull();
		expect(mixed.querySelector("svg.lucide-folder-lock")).not.toBeNull();
		expect(outside.querySelector("svg.lucide-folder-lock")).not.toBeNull();
		expect(unknown.querySelector("svg.lucide-folder-lock")).not.toBeNull();
		expect(ancestor.querySelector(".gpg-crypt-encryption-status")).toBeNull();
		expect(root.querySelector(".gpg-crypt-encryption-status")).toBeNull();

		store.markEncryptedAndDecrypted("secret/First.md");
		store.markEncryptedAndDecrypted("secret/Second.md");
		renderer!.render();
		expect(secret.querySelector("svg.lucide-unlock")).not.toBeNull();

		harness!.settings().showPartialEncryptionStatus = false;
		renderer!.render();
		expect(mixed.querySelector(".gpg-crypt-encryption-status")).toBeNull();
		expect(outside.querySelector(".gpg-crypt-encryption-status")).toBeNull();
	});

	test("removes indicators when the feature is disabled or unloaded", async () => {
		const { store } = await createRenderer({
			files: { "Encrypted.md": CIPHERTEXT_NOPASS },
		});
		const entry = addExplorerEntry("file", "Encrypted.md", "Encrypted.md");
		store.setDiskStatus("Encrypted.md", true);
		renderer!.render();
		expect(entry.querySelector(".gpg-crypt-encryption-status")).not.toBeNull();

		harness!.settings().showEncryptionStatus = false;
		renderer!.render();
		expect(entry.querySelector(".gpg-crypt-encryption-status")).toBeNull();

		harness!.settings().showEncryptionStatus = true;
		renderer!.onUnload();
		renderer!.enable();
		renderer!.renderAfterFileExplorerUpdate();
		renderer!.render();
		expect(entry.querySelector(".gpg-crypt-encryption-status")).toBeNull();
	});

	test("debounces external explorer mutations and ignores its own icon mutations", async () => {
		const { store, onMutation } = await createRenderer({
			files: { "Encrypted.md": CIPHERTEXT_NOPASS },
		});
		const explorer = document.createElement("div");
		explorer.className = "nav-files-container";
		document.body.appendChild(explorer);
		addExplorerEntry("file", "Encrypted.md", "Encrypted.md", explorer);
		store.setDiskStatus("Encrypted.md", true);
		renderer!.enable();
		renderer!.enable();
		explorer.appendChild(document.createElement("div"));
		explorer.appendChild(document.createTextNode("external"));
		await flush();
		explorer.appendChild(document.createElement("div"));
		await flush(75);
		expect(onMutation).toHaveBeenCalledTimes(1);

		onMutation.mockClear();
		renderer!.render();
		await flush(75);
		expect(onMutation).not.toHaveBeenCalled();
	});

	test("cancels pending observer refreshes and delayed renders", async () => {
		const { store, onMutation } = await createRenderer({
			files: { "Encrypted.md": CIPHERTEXT_NOPASS },
		});
		const explorer = document.createElement("div");
		explorer.className = "nav-files-container";
		document.body.appendChild(explorer);
		const entry = addExplorerEntry("file", "Encrypted.md", "Encrypted.md", explorer);
		store.setDiskStatus("Encrypted.md", true);
		renderer!.enable();
		explorer.appendChild(document.createElement("div"));
		await flush();
		renderer!.renderAfterFileExplorerUpdate();
		renderer!.disable();
		await flush(75);

		expect(onMutation).not.toHaveBeenCalled();
		expect(entry.querySelector(".gpg-crypt-encryption-status")).toBeNull();
	});
});
