"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SpinalDocument = void 0;
const spinal_core_connectorjs_1 = require("spinal-core-connectorjs");
const spinal_env_viewer_graph_service_1 = require("spinal-env-viewer-graph-service");
const files_1 = require("../utils/files");
const constants_1 = require("../Models/constants");
const FileVersion_1 = require("./FileVersion");
const versionUtils_1 = require("../utils/versionUtils");
class SpinalDocument extends spinal_core_connectorjs_1.File {
    constructor(name, initialVersion, info = {}) {
        name = name || "";
        if (!initialVersion)
            initialVersion = new spinal_core_connectorjs_1.Lst();
        const isDirectory = !(0, files_1.isFileVersion)(initialVersion);
        if (!info.model_type)
            info.model_type = isDirectory ? constants_1.DIRECTORY_MODEL_TYPE : constants_1.FILE_MODEL_TYPE;
        if (!info.icon)
            info.icon = isDirectory ? "folder" : "file";
        super(name, undefined, info);
        this._node = null;
        if (!name || !initialVersion)
            return;
        const element = isDirectory ? initialVersion : undefined;
        if (element)
            this.mod_attr("_ptr", new spinal_core_connectorjs_1.Ptr(element));
        this._addNodeToInfo();
        if (!isDirectory) {
            this.add_attr({
                currentVersion: new spinal_core_connectorjs_1.Ptr(initialVersion),
                versionHistory: new spinal_core_connectorjs_1.Ptr(new spinal_core_connectorjs_1.Lst([initialVersion])),
                hashes: new spinal_core_connectorjs_1.Lst(Array.from(initialVersion.hashes)),
            });
        }
        // this.add_attr({});
        // this.createNode();
    }
    async getDirectoryElement() {
        if (!this.isDirectory())
            return null;
        return new Promise((resolve) => this._ptr.load((element) => resolve(element)));
    }
    async updateVersion(buffer, versionName, chunkSize) {
        if (this.isDirectory())
            throw new Error("Cannot update version of a directory.");
        const versionHistory = await this._loadVersionHistory();
        // Version names must be unique: a version is read, restored and removed by its name.
        const existingNames = Array.from(versionHistory).map((version) => `${version.version?.get()}`);
        if (versionName && existingNames.includes(`${versionName}`))
            throw (0, files_1.createDocumentaryError)(`Version "${versionName}" already exists for this file.`, 409);
        const newVersionName = versionName || this._getNextVersionNumber(existingNames);
        // Checked before any write: an empty file has no chunk, so the version would have no content.
        const fileBuffer = await (0, files_1.convertFileToBuffer)(buffer);
        if (fileBuffer.length === 0)
            throw (0, files_1.createDocumentaryError)("The file is empty: empty files cannot be stored.", 400);
        const hashes = await versionUtils_1.default.getInstance().convertFileToHashes(fileBuffer, Array.from(this.hashes), chunkSize);
        const newVersion = new FileVersion_1.default({ version: newVersionName, hashes });
        versionHistory.push(newVersion); // Add new version to history
        this.hashes.concat(newVersion.hashes); // Update file hashes with new version's hashes
        this.mod_attr("currentVersion", new spinal_core_connectorjs_1.Ptr(newVersion)); // Update current version pointer
        return newVersion;
    }
    getCurrentVersion() {
        if (this.isDirectory())
            throw new Error("Directories do not have versions.");
        return new Promise((resolve, reject) => {
            try {
                this.currentVersion?.load((version) => resolve(version));
            }
            catch (error) {
                reject(error);
            }
        });
    }
    async setAsCurrentVersion(versionName) {
        if (this.isDirectory())
            throw new Error("Directories do not have versions.");
        const version = await this.getVersionByName(versionName);
        if (!version)
            throw new Error(`Version ${versionName} not found.`);
        this.mod_attr("currentVersion", new spinal_core_connectorjs_1.Ptr(version));
        return version;
    }
    async getCurrentVersionAsBuffer(hubUrl = "") {
        if (this.isDirectory())
            throw new Error("Directories do not have versions.");
        const currentVersion = await this.getCurrentVersion();
        return currentVersion.getAsBuffer(hubUrl);
    }
    async removeVersion(versionName) {
        if (this.isDirectory())
            throw new Error("Cannot remove version of a directory.");
        const currentVersion = await this.getCurrentVersion();
        const isCurrentVersion = currentVersion.version.get() == versionName;
        let versionHistory = await this._loadVersionHistory();
        const versionsArray = Array.from(versionHistory);
        // If the version to remove is not the current version, simply remove it from the history
        if (!isCurrentVersion) {
            const versionFound = versionsArray.find((version) => version.version.get() == versionName);
            if (!versionFound)
                throw new Error(`Version ${versionName} not found.`);
            if (versionsArray.length == 1)
                throw new Error("Cannot remove the only version of the file.");
            versionHistory.remove(versionFound);
            return true;
        }
        // The current version is replaced by the most recent of the other versions.
        const isCurrent = (version) => version === currentVersion || (typeof version._server_id !== "undefined" && version._server_id === currentVersion._server_id);
        const otherVersions = versionsArray.filter((version) => !isCurrent(version));
        if (otherVersions.length == 0)
            throw new Error("Cannot remove the only version of the file.");
        // Most recent by creation date; on equal dates, the last one added to the history.
        const nextVersion = otherVersions.reduce((latest, version) => (version.creationDate.get() >= latest.creationDate.get() ? version : latest));
        this.mod_attr("currentVersion", new spinal_core_connectorjs_1.Ptr(nextVersion)); // Set the most recent remaining version as the current version
        for (const version of versionsArray) {
            if (isCurrent(version))
                versionHistory.remove(version); // Remove the current version from history
        }
        return true;
    }
    async getVersionByName(versionName) {
        if (this.isDirectory())
            throw new Error("Directories do not have versions.");
        const versionHistory = await this._loadVersionHistory();
        for (const version of versionHistory) {
            if (version.version.get() == versionName) {
                return version;
            }
        }
        return null; // Return null if the version is not found
    }
    async getVersionHistory() {
        if (this.isDirectory())
            throw new Error("Directories do not have versions.");
        const historyLst = await this._loadVersionHistory();
        return Array.from(historyLst);
    }
    async linkToNode(parentNode, contextNode) {
        if (!this._node)
            await this.createNode();
        if (!(parentNode instanceof spinal_env_viewer_graph_service_1.SpinalNode))
            parentNode = (await parentNode.getNode());
        const relationName = this.isDirectory() ? constants_1.TO_FOLDER_RELATION : constants_1.TO_FILE_RELATION;
        return (0, files_1.addSpinalDocumentAsNodeChild)(parentNode, this._node, relationName, contextNode);
    }
    async remove(unlinkToAll = true) {
        return this._remove(unlinkToAll, new Set());
    }
    async _remove(unlinkToAll, visited) {
        if (!this._node)
            this._node = (await this.getNode());
        if (!this._node)
            return false;
        const node = this._node;
        if (visited.has(node))
            return true;
        visited.add(node);
        try {
            // Children first: once the directory is detached, they can no longer be reached from it.
            let childrenRemoved = true;
            if (this.isDirectory()) {
                const children = await node.getChildren([constants_1.TO_FOLDER_RELATION, constants_1.TO_FILE_RELATION]);
                for (const child of children) {
                    if (!(await this._removeChild(child, unlinkToAll, visited)))
                        childrenRemoved = false;
                }
            }
            const parentNodes = await node.getParents([constants_1.TO_FILE_RELATION, constants_1.TO_FOLDER_RELATION]);
            const results = await Promise.all(parentNodes.map(async (parent) => {
                if (!unlinkToAll && (0, files_1.isRootDirectoryNode)(parent))
                    return true;
                return (0, files_1.removeFileNodeFromParent)(parent, node);
            }));
            // If the document is a directory, remove it from its children
            if (this.isDirectory())
                await node._removeFromChildren();
            return childrenRemoved && results.every((result) => result);
        }
        catch (error) {
            return false;
        }
    }
    // A child that has another parent (except a node's files root directory) is only detached from this directory.
    async _removeChild(child, unlinkToAll, visited) {
        const node = this._node;
        const parents = await child.getParents([constants_1.TO_FILE_RELATION, constants_1.TO_FOLDER_RELATION]);
        const hasOtherParent = parents.some((parent) => parent !== node && !(0, files_1.isRootDirectoryNode)(parent));
        const childModel = await (0, files_1.getFileModelFromNode)(child);
        if (hasOtherParent || !(childModel instanceof SpinalDocument))
            return (0, files_1.removeFileNodeFromParent)(node, child);
        return childModel._remove(unlinkToAll, visited);
    }
    async removeFromParent(parentNode) {
        if (!this._node)
            this._node = (await this.getNode());
        if (!this._node)
            return false;
        return (0, files_1.removeFileNodeFromParent)(parentNode, this._node);
    }
    async removeFromContext(contextNode, unLinkRefs = true) {
        if (!this._node)
            this._node = (await this.getNode());
        if (!this._node)
            return Promise.resolve(false);
        // I don't use node.getParentsInContext because it doesn't return the context node if the file is directly linked to it.
        // const parents = await this._node.getParentsInContext(contextNode, [TO_FILE_RELATION, TO_FOLDER_RELATION]);
        const parents = await (0, files_1.getNodeParentsInContext)(this._node, contextNode, [constants_1.TO_FILE_RELATION, constants_1.TO_FOLDER_RELATION]);
        // Not in this context: nothing is removed, and the links to the objects are kept.
        if (parents.length == 0)
            return false;
        const unLinkPromises = parents.map((parent) => (0, files_1.removeFileNodeFromParent)(parent, this._node));
        return Promise.all(unLinkPromises)
            .then(async (results) => {
            // Links to the objects are only removed once the document has left the context.
            if (!results.every((result) => result))
                return false;
            if (!unLinkRefs)
                return true;
            return this.removeAllLinks();
        })
            .catch(() => false);
    }
    async removeAllLinks() {
        if (!this._node)
            this._node = (await this.getNode());
        if (!this._node)
            return false;
        const parents = await this._node.getParents([constants_1.TO_FILE_RELATION, constants_1.TO_FOLDER_RELATION]);
        // Only the links to the objects (through their files root directory) are removed.
        const unlinkPromises = parents.filter((parent) => (0, files_1.isRootDirectoryNode)(parent)).map((parent) => (0, files_1.removeFileNodeFromParent)(parent, this._node));
        return Promise.all(unlinkPromises)
            .then((results) => results.every((result) => result))
            .catch(() => false);
    }
    getNode() {
        if (this._node)
            return Promise.resolve(this._node);
        const infoAttr = this._info;
        const nodePtr = infoAttr?.node;
        if (!nodePtr)
            return Promise.resolve(null);
        return new Promise((resolve) => nodePtr.load((node) => {
            this._node = node;
            resolve(node);
        }));
    }
    async getParentNodes() {
        const fileNode = await this.getNode();
        if (!fileNode)
            return [];
        const parents = await fileNode.getParents();
        return parents;
    }
    async getFilesTreeAsBuffers(hubUrl = "") {
        const node = await this.getNode();
        if (!node)
            return [];
        return (0, files_1.convertTreeToFileBuffers)(node, hubUrl);
    }
    async createNode() {
        const node = await this.getNode();
        if (node)
            return node;
        if (!this._node)
            this._node = this._addNodeToInfo();
        return this._node;
    }
    isDirectory() {
        return this._info?.model_type?.get() == constants_1.DIRECTORY_MODEL_TYPE;
    }
    _addNodeToInfo() {
        const type = this.isDirectory() ? constants_1.DIRECTORY_NODE_TYPE : constants_1.FILE_NODE_TYPE;
        const name = this.name.get();
        const node = new spinal_env_viewer_graph_service_1.SpinalNode(name, type, this);
        this._info.add_attr({ node: new spinal_core_connectorjs_1.Ptr(node) });
        return node;
    }
    // Next automatic version name: highest numeric version name + 1, so it never reuses an existing name.
    _getNextVersionNumber(existingNames) {
        let max = 0;
        for (const name of existingNames) {
            if (/^\d+$/.test(name))
                max = Math.max(max, parseInt(name, 10));
        }
        return max + 1;
    }
    _loadVersionHistory() {
        return new Promise((resolve, reject) => {
            try {
                this.versionHistory?.load((history) => resolve(history));
            }
            catch (error) {
                reject(error);
            }
        });
    }
}
exports.default = SpinalDocument;
exports.SpinalDocument = SpinalDocument;
spinal_core_connectorjs_1.spinalCore.register_models(SpinalDocument, "SpinalDocument");
//# sourceMappingURL=SpinalDocument.js.map