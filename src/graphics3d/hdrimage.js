//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 한 변의 상한. (깨진 머리글이 큰 배열을 짓지 않게)
const MAXIMUM_SIZE = 32768;

// 지수 바이트마다의 배. (2^(e - 136), 가수 바이트를 곱하면 선형 값, 지수 0 은 검정)
const EXPONENT_SCALE_TABLE = new System.Float64Array(256);
for (let exponent = 1; exponent < 256; ++exponent) {
	EXPONENT_SCALE_TABLE[exponent] = System.Math.pow(2, exponent - 136);
}


//==============================================================================
// 바이트 배열로 보기. (ArrayBuffer 나 형식 배열)
//==============================================================================
/**
 * @param { ArrayBuffer | ArrayBufferView } source - 파일의 바이트.
 * @returns { Uint8Array } 같은 메모리를 보는 바이트 배열.
 */
function readBytes(source) {
	if (System.ArrayBuffer.isView(source)) {
		return new System.Uint8Array(source.buffer, source.byteOffset, source.byteLength);
	}
	return new System.Uint8Array(source);
}


//==============================================================================
// HDR 그림. (래디언스 .hdr 파일의 RGBE 를 푼 선형 실수 화소)
// - 래디언스 .hdr(RGBE) 은 화소 하나가 빨강, 초록, 파랑의 가수 바이트 셋과 나눠 쓰는 지수 바이트 하나다. 값은 가수 x 2^(지수 - 136) 이고 지수 0 은 검정이다.
//   줄은 압축하지 않은 것, 옛 되풀이 압축(1, 1, 1, 수), 새 되풀이 압축(2, 2, 너비, 채널마다)을 모두 읽는다.
// - 첫 줄이 그림의 맨 윗줄이다. (해상도 줄 "-Y 높이 +X 너비", 아래에서 위로 적은 "+Y" 파일은 뒤집어 읽는다)
// - FORMAT 이 32-bit_rle_rgbe 인 것만 읽는다. (XYZ 색 파일은 던진다) EXPOSURE 줄은 값에 걸지 않는다. (환경의 노출은 LightEnvironment.setEnvironmentExposure)
// - 화소는 RGBA 실수 넷이고 알파는 1 이다. (GPU 의 RGBA16F 에 그대로 올린다)
//==============================================================================
/**
 * @example <caption>화소 하나짜리 .hdr 을 풀어 보기</caption>
 * import { HdrImage } from "./vanilla.js";
 * const header = new TextEncoder().encode("#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 1 +X 1\n");
 * const bytes = new Uint8Array(header.length + 4);
 * bytes.set(header);
 * bytes.set([128, 64, 0, 130], header.length);
 * const hdrImage = HdrImage.decode(bytes);
 * if (hdrImage.getWidth() !== 1 || hdrImage.getData()[0] !== 2 || hdrImage.getData()[1] !== 1) {
 * 	throw new Error("unexpected radiance " + hdrImage.getData()[0]);
 * }
 */
export class HdrImage {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { number } */ #width;
	/** @private @type { number } */ #height;
	/** @private @type { Float32Array } */ #data;

	//==============================================================================
	// 생성. (코드로 지은 선형 화소로도 짓는다)
	//==============================================================================
	/**
	 * @constructor
	 * @param { number } width - 너비.
	 * @param { number } height - 높이.
	 * @param { Float32Array } data - 화소. (줄마다 RGBA 실수 넷, 첫 줄이 맨 윗줄, 선형)
	 */
	constructor(width, height, data) {
		if (data.length !== width * height * 4) {
			throw new System.Error(`HdrImage: 화소 수가 크기와 맞지 않는다. (${width} x ${height}, 실수 ${data.length} 개)`);
		}
		this.#width = width;
		this.#height = height;
		this.#data = data;
	}

	//==============================================================================
	// 너비 반환.
	//==============================================================================
	/**
	 * @returns { number } 너비. (화소)
	 */
	getWidth() {
		return this.#width;
	}

	//==============================================================================
	// 높이 반환.
	//==============================================================================
	/**
	 * @returns { number } 높이. (화소)
	 */
	getHeight() {
		return this.#height;
	}

	//==============================================================================
	// 화소 반환. (RGBA 실수, 선형, 고치지 않는다)
	//==============================================================================
	/**
	 * @returns { Float32Array } 화소. (너비 x 높이 x 4, 첫 줄이 맨 윗줄)
	 */
	getData() {
		return this.#data;
	}

	//==============================================================================
	// 래디언스 .hdr 풀기.
	//==============================================================================
	/**
	 * @param { ArrayBuffer | ArrayBufferView } source - 파일의 바이트.
	 * @returns { HdrImage } 푼 그림. (꼴이 틀리면 까닭을 담아 던진다)
	 * @example <caption>내려받은 .hdr 로 환경맵 짓기</caption>
	 * import { HdrImage, EnvironmentMap } from "./vanilla.js";
	 * async function loadEnvironment(webGL2RenderingContext, url) {
	 * 	const response = await fetch(url);
	 * 	return EnvironmentMap.createFromHdrImage(webGL2RenderingContext, HdrImage.decode(await response.arrayBuffer()));
	 * }
	 * if (typeof loadEnvironment !== "function") {
	 * 	throw new Error("unreachable");
	 * }
	 */
	static decode(source) {
		const bytes = readBytes(source);
		let offset = 0;
		const readLine = () => {
			let end = offset;
			while (end < bytes.length && bytes[end] !== 10) {
				end += 1;
			}
			if (end >= bytes.length) {
				throw new System.Error("HdrImage: 머리글이 끊겼다.");
			}
			let line = "";
			for (let index = offset; index < end; ++index) {
				line += System.String.fromCharCode(bytes[index]);
			}
			offset = end + 1;
			return line.trim();
		};
		if (!readLine().startsWith("#?")) {
			throw new System.Error("HdrImage: 래디언스 .hdr 이 아니다. (첫 줄이 #? 로 시작하지 않는다)");
		}
		for (let line = readLine(); line !== ""; line = readLine()) {
			if (line.startsWith("FORMAT=") && line !== "FORMAT=32-bit_rle_rgbe") {
				throw new System.Error(`HdrImage: 읽지 못하는 화소 꼴이다. (${line})`);
			}
		}
		const resolutionLine = readLine();
		const match = /^([-+])Y\s+(\d+)\s+\+X\s+(\d+)$/.exec(resolutionLine);
		if (match === null) {
			throw new System.Error(`HdrImage: 읽지 못하는 해상도 줄이다. (${resolutionLine})`);
		}
		const height = System.Number(match[2]);
		const width = System.Number(match[3]);
		if (width < 1 || height < 1 || width > MAXIMUM_SIZE || height > MAXIMUM_SIZE) {
			throw new System.Error(`HdrImage: 크기가 범위를 벗어난다. (${width} x ${height})`);
		}
		const isBottomUp = match[1] === "+";
		const data = new System.Float32Array(width * height * 4);
		const scanline = new System.Uint8Array(width * 4);
		for (let row = 0; row < height; ++row) {
			offset = HdrImage.#readScanline(bytes, offset, scanline, width);
			const targetRow = isBottomUp ? height - 1 - row : row;
			let target = targetRow * width * 4;
			for (let column = 0; column < width; ++column) {
				const scale = EXPONENT_SCALE_TABLE[scanline[column * 4 + 3]];
				data[target] = scanline[column * 4] * scale;
				data[target + 1] = scanline[column * 4 + 1] * scale;
				data[target + 2] = scanline[column * 4 + 2] * scale;
				data[target + 3] = 1;
				target += 4;
			}
		}
		return new HdrImage(width, height, data);
	}

	//==============================================================================
	// 한 줄의 RGBE 바이트 풀기. (새 되풀이 압축, 옛 되풀이 압축, 압축하지 않은 줄)
	//==============================================================================
	/**
	 * @param { Uint8Array } bytes - 파일의 바이트.
	 * @param { number } offset - 줄이 시작하는 자리.
	 * @param { Uint8Array } scanline - 푼 바이트를 쓸 곳. (너비 x 4)
	 * @param { number } width - 너비.
	 * @returns { number } 다음 줄의 자리.
	 */
	static #readScanline(bytes, offset, scanline, width) {
		let position = offset;
		const requireBytes = (count) => {
			if (position + count > bytes.length) {
				throw new System.Error("HdrImage: 화소가 끊겼다.");
			}
		};
		requireBytes(4);
		const isChannelPacked = width >= 8 && width <= 0x7fff && bytes[position] === 2 && bytes[position + 1] === 2 && (bytes[position + 2] << 8 | bytes[position + 3]) === width;
		if (isChannelPacked) {
			position += 4;
			for (let channel = 0; channel < 4; ++channel) {
				let column = 0;
				while (column < width) {
					requireBytes(2);
					const code = bytes[position];
					position += 1;
					const isRun = code > 128;
					const count = isRun ? code - 128 : code;
					if (count === 0 || column + count > width) {
						throw new System.Error("HdrImage: 되풀이 압축이 깨졌다.");
					}
					if (!isRun) {
						requireBytes(count);
					}
					for (let index = 0; index < count; ++index) {
						scanline[(column + index) * 4 + channel] = isRun ? bytes[position] : bytes[position + index];
					}
					position += isRun ? 1 : count;
					column += count;
				}
			}
			return position;
		}
		// 압축하지 않은 줄과 옛 되풀이 압축. (가수 셋이 모두 1 이면 앞 화소를 지수 바이트만큼 되풀이, 이어지면 256 배씩)
		let column = 0;
		let shift = 0;
		while (column < width) {
			requireBytes(4);
			if (bytes[position] === 1 && bytes[position + 1] === 1 && bytes[position + 2] === 1) {
				const count = bytes[position + 3] * System.Math.pow(2, shift);
				if (column === 0 || column + count > width) {
					throw new System.Error("HdrImage: 옛 되풀이 압축이 깨졌다.");
				}
				for (let index = 0; index < count * 4; ++index) {
					scanline[column * 4 + index] = scanline[column * 4 + index - 4];
				}
				column += count;
				shift += 8;
			}
			else {
				for (let channel = 0; channel < 4; ++channel) {
					scanline[column * 4 + channel] = bytes[position + channel];
				}
				column += 1;
				shift = 0;
			}
			position += 4;
		}
		return position;
	}
}
