//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;


//==============================================================================
// 글로 저장한(ASCII) FBX 를 노드 레코드로 읽기. (안쪽용, FbxLoader 가 부른다, 러스트 판 src/graphics3d/fbxtext.rs 와 같은 차례)
// - 결과는 이진 FBX 를 읽은 것과 같은 꼴이라 그 뒤의 해석은 하나다. (이름의 "Model::Cube" 도 이진 파일의 "Cube\u0000\u0001Model" 로 바꾼다)
// - 노드는 "이름: 값, 값, ... { 자식 }" 이고, 배열은 "이름: *개수 { a: 값, ... }" 이다. ";" 부터 줄 끝까지는 주석이고, 줄바꿈과 쉼표는 값 사이의 빈칸으로 본다.
// - 뒤에 ":" 이 붙은 낱말이 다음 노드의 이름이다. 붙지 않은 낱말(Y, T, L 같은)은 값이다.
// - 7.0 보다 옛 파일은 이진이든 글이든 오브젝트를 이름으로 잇는 다른 꼴이라 읽지 않는다. (isOldFbx)
//==============================================================================


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const HEAD_BYTE_COUNT = 1024; // 글로 저장한 FBX 인지 볼 앞머리.
const VERSION_BYTE_COUNT = 65536; // 글에서 판 번호를 찾을 앞부분.
const BINARY_MAGIC = "Kaydara FBX Binary";
const BINARY_VERSION_OFFSET = 23;
const MINIMUM_VERSION = 7000;
const MAXIMUM_DEPTH = 64; // 노드가 겹치는 깊이의 한도. (FbxLoader 의 이진 읽기와 같다)
const SAFE_DIGIT_COUNT = 15; // 이 자릿수까지의 정수는 Number 로 정확하다.

const NUMBER_PATTERN = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const INTEGER_PATTERN = /^[+-]?\d+$/;
// 수가 아닌 값과 무한. ("nan", "-nan(ind)", "1.#QNAN0", "-1.#IND", "inf", "1.#INF")
const NAN_PATTERN = /^[+-]?(?:\d\.#(?:q|s)?nan\d*|\d\.#ind\d*|nan(?:\([0-9a-z]*\))?)$/i;
const INFINITY_PATTERN = /^[+-]?(?:\d\.#inf\d*|inf(?:inity)?)$/i;

// 글자의 번호.
const TAB = 0x09;
const LINE_FEED = 0x0a;
const CARRIAGE_RETURN = 0x0d;
const SPACE = 0x20;
const QUOTE = 0x22;
const ASTERISK = 0x2a;
const COMMA = 0x2c;
const COLON = 0x3a;
const SEMICOLON = 0x3b;
const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 글로 저장한 FBX 인지. (첫머리만 본다)
//==============================================================================
/**
 * @param { Uint8Array } bytes - 파일의 바이트.
 * @returns { boolean }
 */
export function isTextFbx(bytes) {
	const headText = System.String.fromCharCode(...bytes.subarray(0, HEAD_BYTE_COUNT));
	return headText.includes("FBXHeaderExtension") || (headText.replace("\u00ef\u00bb\u00bf", "").trimStart().startsWith(";") && headText.includes("FBX"));
}

//==============================================================================
// 읽지 않는 옛 판(7.0 앞)의 FBX 인지. (이진은 머리의 번호, 글은 FBXVersion, 적히지 않았으면 거짓)
//==============================================================================
/**
 * @param { Uint8Array } bytes - 파일의 바이트.
 * @returns { boolean }
 */
export function isOldFbx(bytes) {
	if (bytes.length >= BINARY_VERSION_OFFSET + 4 && System.String.fromCharCode(...bytes.subarray(0, BINARY_MAGIC.length)) === BINARY_MAGIC) {
		return new System.DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(BINARY_VERSION_OFFSET, true) < MINIMUM_VERSION;
	}
	const match = /FBXVersion:\s*(\d+)/.exec(new System.TextDecoder().decode(bytes.subarray(0, VERSION_BYTE_COUNT)));
	return match !== null && System.Number(match[1]) < MINIMUM_VERSION;
}

//==============================================================================
// 글로 저장한 FBX 의 최상위 노드 목록. (읽을 수 없으면 까닭을 담아 던진다)
//==============================================================================
/**
 * @param { Uint8Array } bytes - 파일의 바이트.
 * @returns { Array<{ name: string, properties: Array<{ type: string, value: any }>, children: Array<object> }> }
 */
export function parseTextFbx(bytes) {
	const topNodeList = readNodeList({ text: new System.TextDecoder().decode(bytes), cursor: 0 }, 0);
	const objectsNode = topNodeList.find((node) => node.name === "Objects");
	for (const objectNode of objectsNode !== undefined ? objectsNode.children : []) {
		const nameProperty = objectNode.properties[1];
		if (nameProperty !== undefined && nameProperty.type === "S") {
			nameProperty.value = convertObjectName(nameProperty.value);
		}
		if (objectNode.name === "Video") {
			for (const contentNode of objectNode.children.filter((child) => child.name === "Content")) {
				contentNode.properties = [{ type: "R", value: decodeBase64(contentNode.properties.filter((property) => property.type === "S").map((property) => property.value)) }];
			}
		}
	}
	return topNodeList;
}

//==============================================================================
// 오브젝트의 이름을 이진 파일의 꼴로. ("Model::Cube" 는 "Cube\u0000\u0001Model")
//==============================================================================
function convertObjectName(text) {
	const separatorIndex = text.indexOf("::");
	return separatorIndex !== -1 ? `${text.substring(separatorIndex + 2)}\u0000\u0001${text.substring(0, separatorIndex)}` : text;
}

//==============================================================================
// 빈칸, 쉼표, 주석을 지나 다음 글자의 번호. (끝이면 NaN)
//==============================================================================
function skipBlank(reader) {
	const text = reader.text;
	while (true) {
		const code = text.charCodeAt(reader.cursor);
		if (isBlank(code)) {
			++reader.cursor;
		}
		else if (code === SEMICOLON) {
			const lineEnd = text.indexOf("\n", reader.cursor);
			reader.cursor = lineEnd !== -1 ? lineEnd : text.length;
		}
		else {
			return code;
		}
	}
}

//==============================================================================
// 값 사이의 빈칸인지.
//==============================================================================
function isBlank(code) {
	return code === SPACE || code === COMMA || code === LINE_FEED || code === CARRIAGE_RETURN || code === TAB;
}

//==============================================================================
// 낱말 하나. (빈칸, 쉼표, 주석, 따옴표, 괄호, ":" 앞까지)
//==============================================================================
function readWord(reader) {
	const text = reader.text;
	const start = reader.cursor;
	while (reader.cursor < text.length) {
		const code = text.charCodeAt(reader.cursor);
		if (isBlank(code) || code === COLON || code === SEMICOLON || code === QUOTE || code === OPEN_BRACE || code === CLOSE_BRACE) {
			break;
		}
		++reader.cursor;
	}
	return text.substring(start, reader.cursor);
}

//==============================================================================
// 따옴표 안의 글. (따옴표와 줄바꿈은 &quot; &cr; &lf; 로 적혀 있다)
//==============================================================================
function readQuotedText(reader) {
	const end = reader.text.indexOf("\"", reader.cursor + 1);
	if (end === -1) {
		throw new System.Error("FbxLoader: text has no closing quote.");
	}
	const text = reader.text.substring(reader.cursor + 1, end);
	reader.cursor = end + 1;
	return text.includes("&") ? text.replaceAll("&quot;", "\"").replaceAll("&cr;", "\r").replaceAll("&lf;", "\n") : text;
}

//==============================================================================
// 노드의 목록. (depth 가 0 이면 파일의 끝까지, 아니면 닫는 괄호까지)
//==============================================================================
function readNodeList(reader, depth) {
	if (depth > MAXIMUM_DEPTH) {
		throw new System.Error("FbxLoader: nodes are nested too deeply.");
	}
	const nodeList = [];
	while (true) {
		const code = skipBlank(reader);
		if (System.Number.isNaN(code)) {
			if (depth > 0) {
				throw new System.Error("FbxLoader: file ends inside a node.");
			}
			return nodeList;
		}
		if (code === CLOSE_BRACE && depth > 0) {
			++reader.cursor;
			return nodeList;
		}
		const name = readWord(reader);
		if (name === "" || skipBlank(reader) !== COLON) {
			throw new System.Error(`FbxLoader: node name is expected at ${reader.cursor}.`);
		}
		++reader.cursor;
		nodeList.push(readNode(reader, name, depth));
	}
}

//==============================================================================
// 이름 다음의 값과 자식.
//==============================================================================
function readNode(reader, name, depth) {
	const node = { name: name, properties: [], children: [] };
	while (true) {
		const code = skipBlank(reader);
		if (System.Number.isNaN(code) || code === CLOSE_BRACE) {
			return node;
		}
		if (code === OPEN_BRACE) {
			++reader.cursor;
			node.children = readNodeList(reader, depth + 1);
			return node;
		}
		if (code === QUOTE) {
			node.properties.push({ type: "S", value: readQuotedText(reader) });
			continue;
		}
		if (code === ASTERISK) {
			++reader.cursor;
			node.properties.push(readArray(reader));
			return node;
		}
		const start = reader.cursor;
		const word = readWord(reader);
		if (skipBlank(reader) === COLON) {
			// 다음 노드의 이름이다.
			reader.cursor = start;
			return node;
		}
		node.properties.push(readWordValue(word));
	}
}

//==============================================================================
// 따옴표 없는 값 하나. (정수, 실수, 참거짓 글자, 그 밖의 낱말은 글)
//==============================================================================
function readWordValue(word) {
	if (INTEGER_PATTERN.test(word)) {
		return readInteger(word);
	}
	const number = readNumber(word);
	if (number !== null) {
		return { type: "D", value: number };
	}
	if (word === "T" || word === "Y" || word === "W") {
		return { type: "C", value: true };
	}
	if (word === "F" || word === "N") {
		return { type: "C", value: false };
	}
	return { type: "S", value: word };
}

//==============================================================================
// 정수. (Number 로 정확하지 않으면 BigInt, 64 비트를 넘으면 실수)
//==============================================================================
function readInteger(word) {
	if (word.length <= SAFE_DIGIT_COUNT) {
		return { type: "L", value: System.Number(word) + 0 };
	}
	const isNegative = word.startsWith("-");
	const magnitude = System.BigInt(word.replace(/^[+-]/, ""));
	const bigValue = isNegative ? -magnitude : magnitude;
	if (System.BigInt.asIntN(64, bigValue) !== bigValue) {
		return { type: "D", value: System.Number(word) };
	}
	const value = System.Number(bigValue);
	return { type: "L", value: System.Number.isSafeInteger(value) ? value : bigValue };
}

//==============================================================================
// 수. (수가 아닌 낱말이면 null)
//==============================================================================
function readNumber(word) {
	if (NUMBER_PATTERN.test(word)) {
		return System.Number(word);
	}
	if (NAN_PATTERN.test(word)) {
		return System.Number.NaN;
	}
	if (INFINITY_PATTERN.test(word)) {
		return word.startsWith("-") ? -System.Infinity : System.Infinity;
	}
	return null;
}

//==============================================================================
// 배열. ("*개수 { a: 값, ... }" 의 개수부터, 모두 정수이면 l 아니면 d)
//==============================================================================
function readArray(reader) {
	const countWord = readWord(reader);
	if (!/^\d+$/.test(countWord) || skipBlank(reader) !== OPEN_BRACE) {
		throw new System.Error("FbxLoader: array has no length or body.");
	}
	const count = System.Number(countWord);
	++reader.cursor;
	const value = [];
	let isInteger = true;
	while (true) {
		const code = skipBlank(reader);
		if (System.Number.isNaN(code)) {
			throw new System.Error("FbxLoader: file ends inside a node.");
		}
		if (code === CLOSE_BRACE) {
			++reader.cursor;
			break;
		}
		const word = readWord(reader);
		if (value.length === 0 && skipBlank(reader) === COLON) {
			++reader.cursor;
			continue;
		}
		const number = readNumber(word);
		if (number === null) {
			throw new System.Error(`FbxLoader: array has a value that is not a number: ${word}`);
		}
		if (INTEGER_PATTERN.test(word)) {
			value.push(number + 0);
		}
		else {
			isInteger = false;
			value.push(number);
		}
	}
	if (value.length < count) {
		throw new System.Error("FbxLoader: array property is shorter than its length.");
	}
	value.length = count;
	return { type: isInteger ? "l" : "d", value: value };
}

//==============================================================================
// 나눠 적은 base64 를 바이트로. (조각이 저마다 "=" 로 끝나도, 한 글을 자른 것이어도 읽는다)
//==============================================================================
function decodeBase64(textList) {
	const bytes = new System.Uint8Array(textList.reduce((sum, text) => sum + System.Math.floor(text.length * 3 / 4) + 3, 0));
	let byteCount = 0;
	let bits = 0;
	let bitCount = 0;
	for (const text of textList) {
		for (let index = 0; index < text.length; ++index) {
			const code = text.charCodeAt(index);
			let digit = -1;
			if (code >= 0x41 && code <= 0x5a) {
				digit = code - 0x41;
			}
			else if (code >= 0x61 && code <= 0x7a) {
				digit = code - 0x61 + 26;
			}
			else if (code >= 0x30 && code <= 0x39) {
				digit = code - 0x30 + 52;
			}
			else if (code === 0x2b) {
				digit = 62;
			}
			else if (code === 0x2f) {
				digit = 63;
			}
			else if (code === 0x3d) {
				bits = 0;
				bitCount = 0;
			}
			if (digit === -1) {
				continue;
			}
			bits = ((bits << 6) | digit) & 0xffff;
			bitCount += 6;
			if (bitCount >= 8) {
				bitCount -= 8;
				bytes[byteCount] = (bits >> bitCount) & 0xff;
				++byteCount;
			}
		}
	}
	return bytes.slice(0, byteCount);
}
