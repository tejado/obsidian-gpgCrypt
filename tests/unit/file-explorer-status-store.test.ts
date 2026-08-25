import { describe, expect, test } from "vitest";
import FileExplorerStatusStore from "../../src/common/FileExplorerStatusStore";

describe("FileExplorerStatusStore", () => {
	test("normalizes paths and ignores decryption markers for plaintext or unknown files", () => {
		const store = new FileExplorerStatusStore();
		store.setDiskStatus("folder//Encrypted.md", true);
		store.markDecrypted("folder/Plain.md", "plain-cache");
		store.markDecrypted("folder/Missing.md", "missing-cache");

		expect(store.has("folder/Encrypted.md")).toBe(true);
		expect(store.get("folder//Encrypted.md")?.isEncrypted).toBe(true);
		expect(store.get("folder/Plain.md")).toBeUndefined();
		expect(store.get("folder/Missing.md")).toBeUndefined();
	});

	test("clears availability when the disk status is observed again", () => {
		const store = new FileExplorerStatusStore();
		expect(store.setDiskStatus("manual.md", true)).toBe(true);
		store.markEncryptedAndDecrypted("manual.md");
		store.markPermanentlyDecrypted("plain.md");
		store.markDecrypted("manual.md", "cache");

		expect(store.setDiskStatus("manual.md", true)).toBe(true);
		expect(store.setDiskStatus("plain.md", false)).toBe(false);
		expect(store.setDiskStatus("new.md", false)).toBe(true);

		expect(store.get("manual.md")).toEqual({ isEncrypted: true, decryption: null });
		expect(store.get("plain.md")).toEqual({ isEncrypted: false, decryption: null });
	});

	test("moves complete folder subtrees during a rename", () => {
		const store = new FileExplorerStatusStore();
		store.setDiskStatus("old/Encrypted.md", true);
		store.setDiskStatus("old/nested/Plain.md", false);

		expect(store.movePath("old", "new")).toBe(true);
		expect(store.get("old/Encrypted.md")).toBeUndefined();
		expect(store.get("new/Encrypted.md")?.isEncrypted).toBe(true);
		expect(store.get("new/nested/Plain.md")?.isEncrypted).toBe(false);
	});

	test("removes complete folder subtrees during deletion", () => {
		const store = new FileExplorerStatusStore();
		store.setDiskStatus("parent/Encrypted.md", true);
		store.setDiskStatus("parent/nested/Encrypted.md", true);
		store.setDiskStatus("sibling/Encrypted.md", true);

		expect(store.deletePath("parent")).toBe(true);
		expect(store.get("parent/Encrypted.md")).toBeUndefined();
		expect(store.get("parent/nested/Encrypted.md")).toBeUndefined();
		expect(store.get("sibling/Encrypted.md")).toBeDefined();
	});

	test("keeps cache and manual decryption availability distinct", () => {
		const store = new FileExplorerStatusStore();
		store.setDiskStatus("manual.md", true);
		store.setDiskStatus("cached.md", true);
		store.markEncryptedAndDecrypted("manual.md");
		store.markDecrypted("cached.md", "cache");

		expect(store.get("manual.md")?.decryption).toEqual({ kind: "manual" });
		expect(store.get("cached.md")?.decryption).toEqual({ kind: "cache", cacheKey: "cache" });
		store.clearDecryptedForCache("cache");
		expect(store.get("manual.md")?.decryption).toEqual({ kind: "manual" });
		expect(store.get("cached.md")?.decryption).toBeNull();
	});

	test("reports whether cache and open-file reconciliation changed state", () => {
		const store = new FileExplorerStatusStore();
		store.setDiskStatus("cached.md", true);
		store.markDecrypted("cached.md", "cache");
		store.markEncryptedAndDecrypted("manual.md");
		store.setDiskStatus("plain.md", false);

		expect(store.clearDecryptedForCache("other-cache")).toBe(false);
		expect(store.reconcileOpenFiles(["cached.md", "manual.md"])).toBe(false);
		expect(store.reconcileOpenFiles([])).toBe(true);
		expect(store.get("cached.md")?.decryption).toBeNull();
		expect(store.get("manual.md")?.decryption).toBeNull();
		expect(store.get("plain.md")?.decryption).toBeNull();
		expect(store.reconcileOpenFiles([])).toBe(false);
	});

	test("returns false for missing deletes and moves and clears all state", () => {
		const store = new FileExplorerStatusStore();
		store.setDiskStatus("note.md", true);

		expect(store.deletePath("missing")).toBe(false);
		expect(store.movePath("missing", "new")).toBe(false);
		store.clear();

		expect(store.has("note.md")).toBe(false);
	});
});
