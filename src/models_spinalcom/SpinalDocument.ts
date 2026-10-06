import { File as SpinalFile, Path, Directory, spinalCore, Ptr, Lst } from "spinal-core-connectorjs";
import { FileExplorer } from "../Models/FileExplorer";
import { SpinalContext, SpinalNode } from "spinal-env-viewer-graph-service";
import { addSpinalDocumentAsNodeChild, convertFileToBuffer, convertTreeToFileBuffers, createDocumentaryError, getFileModelFromNode, getNodeParentsInContext, isFileVersion, isRootDirectoryNode, removeFileNodeFromParent } from "../utils/files";
import { FilesArgType, IFileBufferInfo } from "../interfaces";
import { DIRECTORY_MODEL_TYPE, DIRECTORY_NODE_TYPE, FILE_MODEL_TYPE, FILE_NODE_TYPE, TO_FILE_RELATION, TO_FOLDER_RELATION } from "../Models/constants";
import FileVersion from "./FileVersion";
import VersionUtils from "../utils/versionUtils";

export default class SpinalDocument extends SpinalFile {
	private _node: SpinalNode | null = null;

	constructor(name?: string, initialVersion?: FileVersion | Directory | Lst, info: { [key: string]: any } = {}) {
		name = name || "";

		if (!initialVersion) initialVersion = new Lst();
		const isDirectory = !isFileVersion(initialVersion);

		if (!info.model_type) info.model_type = isDirectory ? DIRECTORY_MODEL_TYPE : FILE_MODEL_TYPE;
		if (!info.icon) info.icon = isDirectory ? "folder" : "file";

		super(name, undefined, info);

		if (!name || !initialVersion) return;

		const element = isDirectory ? initialVersion : undefined;
		if (element) this.mod_attr("_ptr", new Ptr(element));

		this._addNodeToInfo();

		if (!isDirectory) {
			this.add_attr({
				currentVersion: new Ptr(initialVersion),
				versionHistory: new Ptr(new Lst([initialVersion])),
				hashes: new Lst(Array.from(initialVersion.hashes)),
			});
		}

		// this.add_attr({});

		// this.createNode();
	}

	async getDirectoryElement(): Promise<Directory | Lst | null> {
		if (!this.isDirectory()) return null;
		return new Promise((resolve) => this._ptr.load((element: Directory | Lst) => resolve(element)));
	}

	async updateVersion(buffer: Buffer | FilesArgType, versionName?: string, chunkSize?: number): Promise<FileVersion> {
		if (this.isDirectory()) throw new Error("Cannot update version of a directory.");

		const versionHistory = await this._loadVersionHistory();

		// Version names must be unique: a version is read, restored and removed by its name.
		const existingNames = Array.from(versionHistory).map((version: FileVersion) => `${version.version?.get()}`);
		if (versionName && existingNames.includes(`${versionName}`)) throw createDocumentaryError(`Version "${versionName}" already exists for this file.`, 409);
		const newVersionName = versionName || this._getNextVersionNumber(existingNames);

		// Checked before any write: an empty file has no chunk, so the version would have no content.
		const fileBuffer = await convertFileToBuffer(buffer);
		if (fileBuffer.length === 0) throw createDocumentaryError("The file is empty: empty files cannot be stored.", 400);

		const hashes = await VersionUtils.getInstance().convertFileToHashes(fileBuffer, Array.from(this.hashes), chunkSize);
		const newVersion = new FileVersion({ version: newVersionName, hashes });

		versionHistory.push(newVersion); // Add new version to history

		this.hashes.concat(newVersion.hashes); // Update file hashes with new version's hashes

		this.mod_attr("currentVersion", new Ptr(newVersion)); // Update current version pointer
		return newVersion;
	}

	getCurrentVersion(): Promise<FileVersion> {
		if (this.isDirectory()) throw new Error("Directories do not have versions.");

		return new Promise((resolve, reject) => {
			try {
				this.currentVersion?.load((version: FileVersion) => resolve(version));
			} catch (error) {
				reject(error);
			}
		});
	}

	async setAsCurrentVersion(versionName: string): Promise<FileVersion> {
		if (this.isDirectory()) throw new Error("Directories do not have versions.");
		const version = await this.getVersionByName(versionName);
		if (!version) throw new Error(`Version ${versionName} not found.`);

		this.mod_attr("currentVersion", new Ptr(version));
		return version;
	}

	async getCurrentVersionAsBuffer(hubUrl: string = ""): Promise<Buffer> {
		if (this.isDirectory()) throw new Error("Directories do not have versions.");

		const currentVersion = await this.getCurrentVersion();
		return currentVersion.getAsBuffer(hubUrl);
	}

	async removeVersion(versionName: string): Promise<boolean> {
		if (this.isDirectory()) throw new Error("Cannot remove version of a directory.");

		const currentVersion = await this.getCurrentVersion();
		const isCurrentVersion = currentVersion.version.get() == versionName;

		let versionHistory = await this._loadVersionHistory();
		const versionsArray = Array.from(versionHistory);

		// If the version to remove is not the current version, simply remove it from the history
		if (!isCurrentVersion) {
			const versionFound = versionsArray.find((version: FileVersion) => version.version.get() == versionName);
			if (!versionFound) throw new Error(`Version ${versionName} not found.`);
			if (versionsArray.length == 1) throw new Error("Cannot remove the only version of the file.");
			versionHistory.remove(versionFound);
			return true;
		}

		// The current version is replaced by the most recent of the other versions.
		const isCurrent = (version: FileVersion) => version === currentVersion || (typeof version._server_id !== "undefined" && version._server_id === currentVersion._server_id);
		const otherVersions = versionsArray.filter((version: FileVersion) => !isCurrent(version));
		if (otherVersions.length == 0) throw new Error("Cannot remove the only version of the file.");

		// Most recent by creation date; on equal dates, the last one added to the history.
		const nextVersion = otherVersions.reduce((latest, version) => (version.creationDate.get() >= latest.creationDate.get() ? version : latest));

		this.mod_attr("currentVersion", new Ptr(nextVersion)); // Set the most recent remaining version as the current version
		for (const version of versionsArray) {
			if (isCurrent(version)) versionHistory.remove(version); // Remove the current version from history
		}

		return true;
	}

	async getVersionByName(versionName: string): Promise<FileVersion | null> {
		if (this.isDirectory()) throw new Error("Directories do not have versions.");

		const versionHistory = await this._loadVersionHistory();
		for (const version of versionHistory) {
			if (version.version.get() == versionName) {
				return version;
			}
		}
		return null; // Return null if the version is not found
	}

	async getVersionHistory(): Promise<FileVersion[]> {
		if (this.isDirectory()) throw new Error("Directories do not have versions.");

		const historyLst = await this._loadVersionHistory();
		return Array.from(historyLst);
	}

	async linkToNode(parentNode: SpinalNode | SpinalDocument, contextNode?: SpinalContext): Promise<SpinalNode> {
		if (!this._node) await this.createNode();

		if (!(parentNode instanceof SpinalNode)) parentNode = (await parentNode.getNode()) as SpinalNode;

		const relationName = this.isDirectory() ? TO_FOLDER_RELATION : TO_FILE_RELATION;
		return addSpinalDocumentAsNodeChild(parentNode, this._node as SpinalNode, relationName, contextNode);
	}

	async remove(unlinkToAll: boolean = true): Promise<boolean> {
		return this._remove(unlinkToAll, new Set());
	}

	private async _remove(unlinkToAll: boolean, visited: Set<SpinalNode>): Promise<boolean> {
		if (!this._node) this._node = (await this.getNode()) as SpinalNode;
		if (!this._node) return false;

		const node = this._node;
		if (visited.has(node)) return true;
		visited.add(node);

		try {
			// Children first: once the directory is detached, they can no longer be reached from it.
			let childrenRemoved = true;
			if (this.isDirectory()) {
				const children = await node.getChildren([TO_FOLDER_RELATION, TO_FILE_RELATION]);
				for (const child of children) {
					if (!(await this._removeChild(child, unlinkToAll, visited))) childrenRemoved = false;
				}
			}

			const parentNodes = await node.getParents([TO_FILE_RELATION, TO_FOLDER_RELATION]);
			const results = await Promise.all(
				parentNodes.map(async (parent) => {
					if (!unlinkToAll && isRootDirectoryNode(parent)) return true;

					return removeFileNodeFromParent(parent, node);
				}),
			);

			// If the document is a directory, remove it from its children
			if (this.isDirectory()) await node._removeFromChildren();
			return childrenRemoved && results.every((result) => result);
		} catch (error) {
			return false;
		}
	}

	// A child that has another parent (except a node's files root directory) is only detached from this directory.
	private async _removeChild(child: SpinalNode, unlinkToAll: boolean, visited: Set<SpinalNode>): Promise<boolean> {
		const node = this._node as SpinalNode;
		const parents = await child.getParents([TO_FILE_RELATION, TO_FOLDER_RELATION]);
		const hasOtherParent = parents.some((parent) => parent !== node && !isRootDirectoryNode(parent));
		const childModel = await getFileModelFromNode(child);

		if (hasOtherParent || !(childModel instanceof SpinalDocument)) return removeFileNodeFromParent(node, child);
		return childModel._remove(unlinkToAll, visited);
	}

	async removeFromParent(parentNode: SpinalNode): Promise<boolean> {
		if (!this._node) this._node = (await this.getNode()) as SpinalNode;
		if (!this._node) return false;

		return removeFileNodeFromParent(parentNode, this._node as SpinalNode);
	}

	async removeFromContext(contextNode: SpinalContext, unLinkRefs: boolean = true): Promise<boolean> {
		if (!this._node) this._node = (await this.getNode()) as SpinalNode;
		if (!this._node) return Promise.resolve(false);

		// I don't use node.getParentsInContext because it doesn't return the context node if the file is directly linked to it.
		// const parents = await this._node.getParentsInContext(contextNode, [TO_FILE_RELATION, TO_FOLDER_RELATION]);

		const parents = await getNodeParentsInContext(this._node, contextNode, [TO_FILE_RELATION, TO_FOLDER_RELATION]);
		// Not in this context: nothing is removed, and the links to the objects are kept.
		if (parents.length == 0) return false;

		const unLinkPromises = parents.map((parent) => removeFileNodeFromParent(parent, this._node as SpinalNode));
		return Promise.all(unLinkPromises)
			.then(async (results) => {
				// Links to the objects are only removed once the document has left the context.
				if (!results.every((result) => result)) return false;
				if (!unLinkRefs) return true;
				return this.removeAllLinks();
			})
			.catch(() => false);
	}

	async removeAllLinks(): Promise<boolean> {
		if (!this._node) this._node = (await this.getNode()) as SpinalNode;
		if (!this._node) return false;

		const parents = await this._node.getParents([TO_FILE_RELATION, TO_FOLDER_RELATION]);
		// Only the links to the objects (through their files root directory) are removed.
		const unlinkPromises = parents.filter((parent) => isRootDirectoryNode(parent)).map((parent) => removeFileNodeFromParent(parent, this._node as SpinalNode));

		return Promise.all(unlinkPromises)
			.then((results) => results.every((result) => result))
			.catch(() => false);
	}

	getNode(): Promise<SpinalNode | null> {
		if (this._node) return Promise.resolve(this._node);

		const infoAttr: ({ node?: spinal.Ptr<SpinalNode> } & { [key: string]: any }) | null = this._info;

		const nodePtr = infoAttr?.node;

		if (!nodePtr) return Promise.resolve(null);

		return new Promise((resolve) =>
			nodePtr.load((node: SpinalNode) => {
				this._node = node;
				resolve(node);
			}),
		);
	}

	async getParentNodes() {
		const fileNode = await this.getNode();
		if (!fileNode) return [];

		const parents = await fileNode.getParents();
		return parents;
	}

	async getFilesTreeAsBuffers(hubUrl: string = ""): Promise<IFileBufferInfo[]> {
		const node = await this.getNode();
		if (!node) return [];

		return convertTreeToFileBuffers(node, hubUrl);
	}

	async createNode(): Promise<SpinalNode> {
		const node = await this.getNode();
		if (node) return node;

		if (!this._node) this._node = this._addNodeToInfo();

		return this._node;
	}

	isDirectory(): boolean {
		return this._info?.model_type?.get() == DIRECTORY_MODEL_TYPE;
	}

	private _addNodeToInfo() {
		const type = this.isDirectory() ? DIRECTORY_NODE_TYPE : FILE_NODE_TYPE;
		const name = this.name.get();

		const node = new SpinalNode(name, type, this);

		this._info.add_attr({ node: new Ptr(node) });

		return node;
	}

	// Next automatic version name: highest numeric version name + 1, so it never reuses an existing name.
	private _getNextVersionNumber(existingNames: string[]): number {
		let max = 0;
		for (const name of existingNames) {
			if (/^\d+$/.test(name)) max = Math.max(max, parseInt(name, 10));
		}
		return max + 1;
	}

	private _loadVersionHistory(): Promise<Lst<FileVersion>> {
		return new Promise((resolve, reject) => {
			try {
				this.versionHistory?.load((history: Lst<FileVersion>) => resolve(history));
			} catch (error) {
				reject(error);
			}
		});
	}
}
spinalCore.register_models(SpinalDocument, "SpinalDocument");
// spinalCore.register_models([SpinalDocument]);
export { SpinalDocument };
