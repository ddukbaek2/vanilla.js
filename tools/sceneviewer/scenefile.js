//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;


//==============================================================================
// 전역 상수 목록.
//==============================================================================
export const SCENE_FILE_SUFFIX = ".scene3d.json";
const GLB_MAGIC = 0x46546c67; // "glTF"

const creditCache = new System.WeakMap(); // 바이트 → 저작자 글.


//==============================================================================
// 전역 함수 목록.
//==============================================================================
export function readFileName(path) {
	return path.slice(path.lastIndexOf("/") + 1);
}

//==============================================================================
// 디스크의 파일에 바로 쓸 수 있는 브라우저인지.
//==============================================================================
export function canWriteFiles() {
	return typeof System.showSaveFilePicker === "function";
}

//==============================================================================
// 파일 내려받게 하기.
//==============================================================================
export function downloadBlob(blob, fileName) {
	const address = System.URL.createObjectURL(blob);
	const linkElement = System.document.createElement("a");
	linkElement.href = address;
	linkElement.download = fileName;
	linkElement.click();
	System.setTimeout(() => {
		System.URL.revokeObjectURL(address);
	}, 1000);
}

//==============================================================================
// 끌어다 놓은 것에서 파일 모으기. (폴더 안까지, 경로 → File)
//==============================================================================
export async function readDroppedFiles(dataTransfer) {
	const fileTable = new System.Map();
	const entryList = System.Array.from(dataTransfer.items).map((item) => typeof item.webkitGetAsEntry === "function" ? item.webkitGetAsEntry() : null).filter((entry) => entry !== null);
	if (entryList.length === 0) {
		for (const file of dataTransfer.files) {
			fileTable.set(file.name, file);
		}
		return fileTable;
	}
	const readEntry = async (entry, directory) => {
		const path = directory + entry.name;
		if (entry.isFile) {
			fileTable.set(path, await new System.Promise((resolve, reject) => entry.file(resolve, reject)));
			return;
		}
		const reader = entry.createReader();
		while (true) {
			const childList = await new System.Promise((resolve, reject) => reader.readEntries(resolve, reject));
			if (childList.length === 0) {
				return;
			}
			for (const child of childList) {
				await readEntry(child, path + "/");
			}
		}
	};
	for (const entry of entryList) {
		await readEntry(entry, "");
	}
	return fileTable;
}

//==============================================================================
// 저장할 자리 고르기. (고르지 않으면 null)
//==============================================================================
/**
 * @param { string } name - 처음 이름.
 * @returns { Promise<FileSystemFileHandle | null> } 고른 자리.
 */
export async function chooseSaveHandle(name) {
	return ignoreAbort(() => System.showSaveFilePicker({ suggestedName: name + SCENE_FILE_SUFFIX, types: [{ description: "Scene3D", accept: { "application/json": [".json"] } }] }));
}

export async function writeHandle(handle, contents) {
	const writable = await handle.createWritable();
	await writable.write(contents);
	await writable.close();
}

//==============================================================================
// 저장할 폴더 고르기. (그만두면 null)
//==============================================================================
export async function chooseFolder() {
	return ignoreAbort(() => System.showDirectoryPicker({ mode: "readwrite" }));
}

//==============================================================================
// 폴더에 씬과 딸린 파일 함께 쓰기. (경로의 폴더까지 만든다)
//==============================================================================
/**
 * @param { FileSystemDirectoryHandle } rootHandle - 고른 폴더.
 * @param { Map<string, any> } fileTable - 경로 → 내용.
 * @param { Function } writtenEvent - 하나를 다 쓸 때마다 부를 함수. ((경로, 내용), 가운데서 실패해도 어디까지 썼는지 안다)
 */
export async function writeFolder(rootHandle, fileTable, writtenEvent) {
	for (const [path, contents] of fileTable) {
		const nameList = path.split("/");
		let directoryHandle = rootHandle;
		for (const name of nameList.slice(0, -1)) {
			directoryHandle = await directoryHandle.getDirectoryHandle(name, { create: true });
		}
		await writeHandle(await directoryHandle.getFileHandle(nameList[nameList.length - 1], { create: true }), contents);
		writtenEvent(path, contents);
	}
}

//==============================================================================
// 쓰면 있던 내용이 사라지는 파일 찾기. (쓸 것과 내용이 같은 것과 아는 내용인 것은 뺀다)
//==============================================================================
/**
 * @param { FileSystemDirectoryHandle } rootHandle - 쓸 폴더.
 * @param { Map<string, any> } fileTable - 쓸 것. (경로 → 바이트나 글)
 * @param { Function } readKnownList - (경로) => 이 씬이 디스크에서 읽었거나 쓴 내용들.
 * @returns { Promise<Array<string>> } 덮게 되는 경로.
 */
export async function findOverwrittenPaths(rootHandle, fileTable, readKnownList) {
	const pathList = [];
	for (const [path, contents] of fileTable) {
		const file = await readFolderFile(rootHandle, path);
		if (file === null) {
			continue;
		}
		const bytes = new System.Uint8Array(await file.arrayBuffer());
		if (![contents, ...readKnownList(path)].some((known) => isSameContents(bytes, known))) {
			pathList.push(path);
		}
	}
	return pathList;
}

async function readFolderFile(rootHandle, path) {
	const nameList = path.split("/");
	try {
		let directoryHandle = rootHandle;
		for (const name of nameList.slice(0, -1)) {
			directoryHandle = await directoryHandle.getDirectoryHandle(name);
		}
		return await (await directoryHandle.getFileHandle(nameList[nameList.length - 1])).getFile();
	}
	catch (error) {
		if (error.name === "NotFoundError") {
			return null;
		}
		throw error;
	}
}

function isSameContents(bytes, contents) {
	const known = typeof contents === "string" ? new System.TextEncoder().encode(contents) : contents;
	return known.length === bytes.length && known.every((value, index) => value === bytes[index]);
}

//==============================================================================
// 파일 고르기. (디스크에 덮어쓸 수 있게 손잡이까지, 안 되는 브라우저면 input 으로)
//==============================================================================
/**
 * @param { object } options - { extensions (".json" 들), isMultiple }.
 * @returns { Promise<Array<object>> } { file, handle }.
 */
export async function chooseFiles(options) {
	if (typeof System.showOpenFilePicker === "function") {
		const handleList = await ignoreAbort(() => System.showOpenFilePicker({ multiple: options.isMultiple, types: [{ description: options.extensions.join(", "), accept: { "application/octet-stream": options.extensions } }] }));
		return handleList !== null ? System.Promise.all(handleList.map(async (handle) => ({ file: await handle.getFile(), handle: handle }))) : [];
	}
	return new System.Promise((resolve) => {
		const input = System.document.createElement("input");
		input.type = "file";
		input.multiple = options.isMultiple;
		input.accept = options.extensions.join(",");
		input.addEventListener("change", () => resolve(System.Array.from(input.files, (file) => ({ file: file, handle: null }))));
		input.addEventListener("cancel", () => resolve([]));
		input.click();
	});
}

//==============================================================================
// 고르는 창을 그냥 닫은 것은 오류가 아니다.
//==============================================================================
async function ignoreAbort(action) {
	try {
		return await action();
	}
	catch (error) {
		if (error.name === "AbortError") {
			return null;
		}
		throw error;
	}
}

//==============================================================================
// 모델 파일에 적힌 저작자. (glTF 의 asset.copyright, VRM 의 저작권 글이나 지은이)
//==============================================================================
/**
 * @param { Uint8Array } bytes - 모델 파일.
 * @returns { string } 글. (GLB 가 아니거나 적힌 것이 없으면 "")
 */
export function readModelCredit(bytes) {
	const known = creditCache.get(bytes);
	if (known !== undefined) {
		return known;
	}
	let credit = "";
	const view = new System.DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (bytes.byteLength > 20 && view.getUint32(0, true) === GLB_MAGIC) {
		const { asset, extensions } = System.JSON.parse(new System.TextDecoder().decode(bytes.subarray(20, 20 + view.getUint32(12, true))));
		const extensionTable = extensions !== undefined ? extensions : {};
		const meta = extensionTable.VRMC_vrm !== undefined ? extensionTable.VRMC_vrm.meta : (extensionTable.VRM !== undefined ? extensionTable.VRM.meta : undefined);
		const author = meta !== undefined ? [meta.copyrightInformation, meta.authors !== undefined ? meta.authors.join(", ") : meta.author].find((text) => typeof text === "string" && text !== "") : undefined;
		credit = asset !== undefined && typeof asset.copyright === "string" && asset.copyright !== "" ? asset.copyright : (author !== undefined ? author : "");
	}
	creditCache.set(bytes, credit);
	return credit;
}
