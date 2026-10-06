export interface IFileBufferInfo {
	name: string;
	path: string;
	buffer: Buffer;
}

export interface IFileFormattedInfo {
	name: string;
	path: string;
	serverId: number;
	// Dynamic id of the file's graph node (absent for a legacy File).
	nodeId?: number;
	data: Buffer | string | NodeJS.ReadableStream;
}

export interface IFileInfo {
	name?: string;
	path?: string;
	serverId?: number;
	nodeId?: number;
	data?: Buffer | string | NodeJS.ReadableStream;
}
