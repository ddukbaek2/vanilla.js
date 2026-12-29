//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../../base/object.js";
import { CompressedImage } from "./compressedimage.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// KTX2 머리. (크로노스 KTX File Format Specification 2.0 의 2 장, https://registry.khronos.org/KTX/specs/2.0/ktxspec.v2.html, 수는 모두 리틀 엔디언)
const KTX2_IDENTIFIER = [0xAB, 0x4B, 0x54, 0x58, 0x20, 0x32, 0x30, 0xBB, 0x0D, 0x0A, 0x1A, 0x0A];
const KTX2_HEADER_BYTE_COUNT = 80; // 단계 표 앞까지.
const KTX2_LEVEL_INDEX_BYTE_COUNT = 24; // 단계 하나의 표. (자리, 길이, 푼 길이가 8 바이트씩)
const KTX2_SCHEME_NONE = 0;
const KTX2_SCHEME_BASIS_LZ = 1;
const KTX2_SCHEME_ZSTANDARD = 2;
const KTX2_SCHEME_ZLIB = 3;

// 데이터 꼴 설명. (크로노스 Data Format Specification 1.3 의 3 ~ 5 장, https://registry.khronos.org/DataFormat/specs/1.3/dataformat.1.3.html)
const DATA_FORMAT_BLOCK_BYTE_COUNT = 24; // 기본 설명 블록의 머리. (표본 앞까지)
const DATA_FORMAT_MODEL_ETC1S = 163;
const DATA_FORMAT_MODEL_UASTC = 166;
const DATA_FORMAT_FLAG_ALPHA_PREMULTIPLIED = 1;

// 알파가 드는 꼴.
const ALPHA_NONE = 0; // 알파가 없다.
const ALPHA_PUNCH_THROUGH = 1; // 0 이나 1 이고 투명 화소의 색이 0 이다. (곧은 알파로 읽어도 미리 곱한 알파로 읽어도 같다)
const ALPHA_FULL = 2; // 0 ~ 1.


//==============================================================================
// GPU 압축 텍스처의 꼴. (값은 파일 이름에 쓰기 좋은 글이고 러스트 판 CompressedTextureFormat::get_name 과 같다)
// - rgba16Float 만 누르지 않은 꼴이다. (굽는 도구가 내는 HDR 라이트맵을 같은 파일 꼴로 읽으려고 든다, 확장 없이 모든 기기가 받고 색으로 읽지 않는다)
// - BC 는 데스크탑과 콘솔, ASTC 와 ETC2 는 모바일 GPU 의 꼴이다. 화소마다 비트는 괄호 안의 수다. (RGBA8 은 32)
//==============================================================================
/**
 * @example <caption>꼴마다 준비한 파일 가운데 기기가 받는 첫 번째 고르기</caption>
 * import { CompressedTexture, CompressedTextureFormat } from "./vanilla.js";
 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
 * const format = CompressedTexture.selectFormat(webGL2RenderingContext, [CompressedTextureFormat.bc7, CompressedTextureFormat.astc4x4, CompressedTextureFormat.bc3]);
 * const fileName = format !== null ? `rock.${format}.ktx2` : "rock.png";
 * console.log(fileName);
 */
export const CompressedTextureFormat = System.Object.freeze({
	bc1Rgb: "bc1Rgb", // BC1(DXT1), 알파 없음. (4)
	bc1Rgba: "bc1Rgba", // BC1(DXT1), 알파 1 비트. (4)
	bc3: "bc3", // BC3(DXT5), 알파 있음. (8)
	bc4: "bc4", // BC4(RGTC1), 빨강 한 채널. 마스크. (4)
	bc5: "bc5", // BC5(RGTC2), 빨강과 초록 두 채널. 노멀 맵. (8)
	bc7: "bc7", // BC7(BPTC), 알파 있음. (8)
	etc2Rgb8: "etc2Rgb8", // ETC2, 알파 없음. (4)
	etc2Rgb8a1: "etc2Rgb8a1", // ETC2, 알파 1 비트. (4)
	etc2Rgba8: "etc2Rgba8", // ETC2 와 EAC, 알파 있음. (8)
	astc4x4: "astc4x4", // ASTC LDR 4x4. (8)
	astc5x4: "astc5x4", // ASTC LDR 5x4. (6.4)
	astc5x5: "astc5x5", // ASTC LDR 5x5. (5.12)
	astc6x5: "astc6x5", // ASTC LDR 6x5. (4.27)
	astc6x6: "astc6x6", // ASTC LDR 6x6. (3.56)
	astc8x5: "astc8x5", // ASTC LDR 8x5. (3.2)
	astc8x6: "astc8x6", // ASTC LDR 8x6. (2.67)
	astc8x8: "astc8x8", // ASTC LDR 8x8. (2)
	rgba16Float: "rgba16Float", // 누르지 않은 반 정밀도 실수 넷. 라이트맵 같은 HDR 자료. (64)
});

//==============================================================================
// 꼴 하나의 값 짓기. (VkFormat 의 UNORM 과 SRGB, GL 내부 형식의 UNORM 과 sRGB, 없으면 0)
//==============================================================================
/**
 * @param { string } extensionName 이 꼴을 받는 WebGL 확장.
 * @param { number } vulkanFormat VkFormat 의 UNORM 값.
 * @param { number } vulkanColorFormat VkFormat 의 SRGB 값. (없으면 0)
 * @param { number } internalFormat GL 내부 형식.
 * @param { number } colorInternalFormat sRGB GL 내부 형식. (없으면 0)
 * @param { number } blockWidth 블록 너비. (화소)
 * @param { number } blockHeight 블록 높이. (화소)
 * @param { number } blockByteCount 블록 하나의 바이트.
 * @param { number } channelCount 읽히는 채널 수. (1 빨강, 2 빨강과 초록, 3, 4)
 * @param { number } alphaKind 알파가 드는 꼴.
 * @returns { object } 꼴의 값.
 */
function createFormatInfo(extensionName, vulkanFormat, vulkanColorFormat, internalFormat, colorInternalFormat, blockWidth, blockHeight, blockByteCount, channelCount, alphaKind) {
	return {
		extensionName: extensionName, vulkanFormat: vulkanFormat, vulkanColorFormat: vulkanColorFormat, internalFormat: internalFormat, colorInternalFormat: colorInternalFormat,
		blockWidth: blockWidth, blockHeight: blockHeight, blockByteCount: blockByteCount, channelCount: channelCount, alphaKind: alphaKind,
	};
}

const EXTENSION_S3TC = "WEBGL_compressed_texture_s3tc";
const EXTENSION_S3TC_SRGB = "WEBGL_compressed_texture_s3tc_srgb";
const EXTENSION_RGTC = "EXT_texture_compression_rgtc";
const EXTENSION_BPTC = "EXT_texture_compression_bptc";
const EXTENSION_ETC = "WEBGL_compressed_texture_etc";
const EXTENSION_ASTC = "WEBGL_compressed_texture_astc";
const EXTENSION_NONE = ""; // 확장이 필요 없는 꼴. (누르지 않은 실수)

// 꼴의 표. (VkFormat 은 Vulkan 1.0 의 값, GL 내부 형식은 위 WebGL 확장의 값)
const FORMAT_INFO_TABLE = new System.Map([
	[CompressedTextureFormat.bc1Rgb, createFormatInfo(EXTENSION_S3TC, 131, 132, 0x83F0, 0x8C4C, 4, 4, 8, 3, ALPHA_NONE)],
	[CompressedTextureFormat.bc1Rgba, createFormatInfo(EXTENSION_S3TC, 133, 134, 0x83F1, 0x8C4D, 4, 4, 8, 4, ALPHA_PUNCH_THROUGH)],
	[CompressedTextureFormat.bc3, createFormatInfo(EXTENSION_S3TC, 137, 138, 0x83F3, 0x8C4F, 4, 4, 16, 4, ALPHA_FULL)],
	[CompressedTextureFormat.bc4, createFormatInfo(EXTENSION_RGTC, 139, 0, 0x8DBB, 0, 4, 4, 8, 1, ALPHA_NONE)],
	[CompressedTextureFormat.bc5, createFormatInfo(EXTENSION_RGTC, 141, 0, 0x8DBD, 0, 4, 4, 16, 2, ALPHA_NONE)],
	[CompressedTextureFormat.bc7, createFormatInfo(EXTENSION_BPTC, 145, 146, 0x8E8C, 0x8E8D, 4, 4, 16, 4, ALPHA_FULL)],
	[CompressedTextureFormat.etc2Rgb8, createFormatInfo(EXTENSION_ETC, 147, 148, 0x9274, 0x9275, 4, 4, 8, 3, ALPHA_NONE)],
	[CompressedTextureFormat.etc2Rgb8a1, createFormatInfo(EXTENSION_ETC, 149, 150, 0x9276, 0x9277, 4, 4, 8, 4, ALPHA_PUNCH_THROUGH)],
	[CompressedTextureFormat.etc2Rgba8, createFormatInfo(EXTENSION_ETC, 151, 152, 0x9278, 0x9279, 4, 4, 16, 4, ALPHA_FULL)],
	[CompressedTextureFormat.astc4x4, createFormatInfo(EXTENSION_ASTC, 157, 158, 0x93B0, 0x93D0, 4, 4, 16, 4, ALPHA_FULL)],
	[CompressedTextureFormat.astc5x4, createFormatInfo(EXTENSION_ASTC, 159, 160, 0x93B1, 0x93D1, 5, 4, 16, 4, ALPHA_FULL)],
	[CompressedTextureFormat.astc5x5, createFormatInfo(EXTENSION_ASTC, 161, 162, 0x93B2, 0x93D2, 5, 5, 16, 4, ALPHA_FULL)],
	[CompressedTextureFormat.astc6x5, createFormatInfo(EXTENSION_ASTC, 163, 164, 0x93B3, 0x93D3, 6, 5, 16, 4, ALPHA_FULL)],
	[CompressedTextureFormat.astc6x6, createFormatInfo(EXTENSION_ASTC, 165, 166, 0x93B4, 0x93D4, 6, 6, 16, 4, ALPHA_FULL)],
	[CompressedTextureFormat.astc8x5, createFormatInfo(EXTENSION_ASTC, 167, 168, 0x93B5, 0x93D5, 8, 5, 16, 4, ALPHA_FULL)],
	[CompressedTextureFormat.astc8x6, createFormatInfo(EXTENSION_ASTC, 169, 170, 0x93B6, 0x93D6, 8, 6, 16, 4, ALPHA_FULL)],
	[CompressedTextureFormat.astc8x8, createFormatInfo(EXTENSION_ASTC, 171, 172, 0x93B7, 0x93D7, 8, 8, 16, 4, ALPHA_FULL)],
	[CompressedTextureFormat.rgba16Float, createFormatInfo(EXTENSION_NONE, 97, 0, 0x881A, 0, 1, 1, 8, 4, ALPHA_FULL)],
]);

// 두 채널(BC5)로 올린 텍스처. (노멀 맵으로 읽을 때 z 를 되살릴지 가린다)
const twoChannelTextureSet = new System.WeakSet();


//==============================================================================
// 단계 하나의 바이트 수. (블록 수 x 블록 바이트, 모자란 가장자리도 블록 하나)
//==============================================================================
/**
 * @param { object } formatInfo 꼴의 값.
 * @param { number } width 그 단계의 너비. (화소)
 * @param { number } height 그 단계의 높이. (화소)
 * @returns { number } 바이트 수.
 */
function computeLevelByteCount(formatInfo, width, height) {
	return System.Math.ceil(width / formatInfo.blockWidth) * System.Math.ceil(height / formatInfo.blockHeight) * formatInfo.blockByteCount;
}

//==============================================================================
// GL 내부 형식으로 압축 텍스처 단계 하나의 바이트 수 셈하기. (GPU 메모리 셈이 쓴다)
//==============================================================================
/**
 * @param { number } internalFormat GL 내부 형식.
 * @param { number } width 그 단계의 너비. (화소)
 * @param { number } height 그 단계의 높이. (화소)
 * @returns { number } 바이트 수. (이 표에 있는 압축 꼴이 아니면 -1)
 */
export function readCompressedLevelByteCount(internalFormat, width, height) {
	for (const formatInfo of FORMAT_INFO_TABLE.values()) {
		if ((formatInfo.extensionName !== EXTENSION_NONE && formatInfo.internalFormat === internalFormat) || (formatInfo.colorInternalFormat !== 0 && formatInfo.colorInternalFormat === internalFormat)) {
			return computeLevelByteCount(formatInfo, width, height);
		}
	}
	return -1;
}

//==============================================================================
// 두 채널(BC5)로 올린 텍스처인지. (노멀 맵이면 셰이더가 xy 에서 z 를 되살린다)
//==============================================================================
/**
 * @param { WebGLTexture | null | undefined } texture 볼 텍스처.
 * @returns { boolean } CompressedTexture 가 BC5 로 올린 텍스처면 참.
 */
export function isTwoChannelTexture(texture) {
	return texture !== null && texture !== undefined && twoChannelTextureSet.has(texture);
}

//==============================================================================
// 두 채널(BC5) 텍스처로 적기. (단계를 나눠 올리는 텍스처 스트리밍이 쓴다)
//==============================================================================
/**
 * @param { WebGLTexture } texture 두 채널로 올린 텍스처.
 */
export function markTwoChannelTexture(texture) {
	twoChannelTextureSet.add(texture);
}

//==============================================================================
// zlib 풀기. (브라우저의 DecompressionStream, deflate 가 RFC 1950 의 zlib 꼴이다)
// - 표에 적힌 크기를 넘으면 바로 멈춘다.
//==============================================================================
/**
 * @param { Uint8Array } bytes 눌린 바이트.
 * @param { number } byteCount 푼 뒤의 바이트 수.
 * @returns { Promise<Uint8Array> } 푼 바이트. (풀지 못하거나 크기가 다르면 거절된다)
 */
async function inflateBytes(bytes, byteCount) {
	const inflatedBytes = new System.Uint8Array(byteCount);
	let writtenByteCount = 0;
	const reader = new System.Blob([bytes]).stream().pipeThrough(new System.DecompressionStream("deflate")).getReader();
	while (true) {
		const { done, value } = await reader.read();
		if (done) {
			break;
		}
		if (writtenByteCount + value.byteLength > byteCount) {
			await reader.cancel();
			throw new System.Error("푼 크기가 표와 다르다");
		}
		inflatedBytes.set(value, writtenByteCount);
		writtenByteCount += value.byteLength;
	}
	if (writtenByteCount !== byteCount) {
		throw new System.Error("푼 크기가 표와 다르다");
	}
	return inflatedBytes;
}

//==============================================================================
// 메타 자료에서 글 값 찾기. (KTXorientation, KTXswizzle, 끝의 NUL 은 뺀다)
//==============================================================================
/**
 * @param { Uint8Array } keyValueBytes 메타 자료 바이트.
 * @param { string } key 열쇠.
 * @returns { string | null } 값. (없으면 null, 꼴이 깨졌으면 던진다)
 */
function findKeyValueText(keyValueBytes, key) {
	const dataView = new System.DataView(keyValueBytes.buffer, keyValueBytes.byteOffset, keyValueBytes.byteLength);
	let offset = 0;
	while (offset + 4 <= keyValueBytes.byteLength) {
		const entryByteCount = dataView.getUint32(offset, true);
		offset += 4;
		if (entryByteCount > keyValueBytes.byteLength - offset) {
			throw new System.Error("CompressedTexture: 메타 자료가 잘렸다");
		}
		const entryBytes = keyValueBytes.subarray(offset, offset + entryByteCount);
		const keyEndIndex = entryBytes.indexOf(0);
		if (keyEndIndex < 0) {
			throw new System.Error("CompressedTexture: 메타 자료의 열쇠가 끝나지 않는다");
		}
		if (String.fromCharCode(...entryBytes.subarray(0, keyEndIndex)) === key) {
			let value = "";
			for (const byte of entryBytes.subarray(keyEndIndex + 1)) {
				if (byte === 0) {
					break;
				}
				value += String.fromCharCode(byte);
			}
			return value;
		}
		offset += System.Math.ceil(entryByteCount / 4) * 4;
	}
	return null;
}

//==============================================================================
// 채널 바꾸기가 그대로인지. (없는 채널은 색이면 0, 알파면 1 이 그대로다, KTX2 명세 5.4)
//==============================================================================
/**
 * @param { string } swizzle KTXswizzle 의 값. (네 글자)
 * @param { number } channelCount 꼴의 채널 수.
 * @returns { boolean } 바꾸지 않고 읽어도 같으면 참.
 */
function isIdentitySwizzle(swizzle, channelCount) {
	if (swizzle.length !== 4) {
		return false;
	}
	for (let index = 0; index < 4; ++index) {
		const absentValue = index === 3 ? "1" : "0";
		if (swizzle[index] !== "rgba"[index] && !(index >= channelCount && swizzle[index] === absentValue)) {
			return false;
		}
	}
	return true;
}


//==============================================================================
// GPU 압축 텍스처. (풀지 않고 GPU 에 그대로 올리는 그림, 크로노스 KTX2 파일을 읽는다, 유니티와 언리얼이 플랫폼마다 텍스처를 BC7, ASTC, ETC2 로 줄이는 자리)
// - 받는 꼴: CompressedTextureFormat 의 것. UNORM 과 SRGB 둘 다. (BC4, BC5 는 UNORM) 밉맵 단계는 파일에 든 것을 모두 올린다.
// - 초압축은 없음과 zlib 만 받는다. Basis Universal(ETC1S, UASTC)과 Zstandard 는 까닭을 알리며 거절한다. (ktx transcode 로 GPU 꼴로 바꿔 둔다, tools/TOOLS.md)
// - 1D, 3D, 배열, 큐브맵은 받지 않는다. BC 는 너비와 높이가 4 의 배수여야 한다. (WebGL 확장의 규칙이고 러스트 판도 같다)
// - 기기마다 받는 꼴이 다르다. 꼴마다 파일을 준비해 두고 selectFormat 으로 받는 첫 번째를 고른다. 하나도 받지 않으면 PNG 같은 보통 그림을 쓴다.
// - 색 공간은 파일의 표시가 아니라 쓰는 쪽이 정한다. (블록 바이트는 UNORM 과 SRGB 가 같다) 3D 는 isColorData 와 엔진의 색 공간을 따르고 2D 는 늘 값 그대로 읽는다.
// - 알파: 2D 는 미리 곱한 알파, 3D 재질은 곧은 알파를 읽는다. 파일의 표시(데이터 꼴 설명의 premultiplied)가 쓰는 쪽과 어긋나면 알리며 거절한다.
//   불투명한 그림이거나 만든 도구가 표시를 남기지 않았으면 setAlphaPremultiplied 로 바로잡는다. (알파가 없거나 1 비트인 꼴은 어느 쪽이든 같아 가르지 않는다)
// - 쓰는 곳: 2D 는 getImage 의 그림을 Sprite, UIImageView 에, 3D 는 Renderer3D.createCompressedTexture 로. createTextureAsync 와 Material 의 이미지 서술에 KTX2 바이트를 주어도 된다.
//==============================================================================
/**
 * @example <caption>받은 KTX2 바이트를 읽어 툰 재질의 바탕색 텍스처로 쓰기</caption>
 * import { ToonRenderer, CompressedTexture } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const response = await fetch("assets/rock.bc7.ktx2");
 * const bytes = new Uint8Array(await response.arrayBuffer());
 * if (CompressedTexture.isCompressedTextureBytes(bytes)) {
 * 	const compressedTexture = await CompressedTexture.createFromBytes(bytes);
 * 	const baseColorTexture = renderer.createCompressedTexture(compressedTexture, { isRepeated: true, anisotropy: 4 });
 * 	console.log(compressedTexture.getFormat(), compressedTexture.getLevelCount());
 * 	renderer.deleteTexture(baseColorTexture);
 * }
 */
export class CompressedTexture extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { string } */ #format;
	/** @private @type { number } */ #width;
	/** @private @type { number } */ #height;
	/** @private @type { Uint8Array[] } */ #levelBytesList; // 단계마다의 블록 바이트. (0 이 가장 크다)
	/** @private @type { boolean } */ #isColorData;
	/** @private @type { boolean } */ #isBottomUp;
	/** @private @type { boolean } */ #isAlphaPremultiplied;
	/** @private @type { CompressedImage | null } */ #image;

	//==============================================================================
	// 생성. (createFromBytes 가 짓는다, 직접 짓지 않는다)
	//==============================================================================
	/**
	 * @constructor
	 * @param { string } format 꼴. (CompressedTextureFormat)
	 * @param { number } width 너비. (픽셀)
	 * @param { number } height 높이. (픽셀)
	 * @param { Uint8Array[] } levelBytesList 단계마다의 블록 바이트. (0 이 가장 크다)
	 * @param { boolean } isColorData sRGB 로 적힌 색인지.
	 * @param { boolean } isBottomUp 아래 줄부터 들었는지.
	 * @param { boolean } isAlphaPremultiplied 미리 곱한 알파인지.
	 */
	constructor(format, width, height, levelBytesList, isColorData, isBottomUp, isAlphaPremultiplied) {
		super();
		this.#format = format;
		this.#width = width;
		this.#height = height;
		this.#levelBytesList = levelBytesList;
		this.#isColorData = isColorData;
		this.#isBottomUp = isBottomUp;
		this.#isAlphaPremultiplied = isAlphaPremultiplied;
		this.#image = null;
	}

	//==============================================================================
	// KTX2 바이트인지. (정적, 앞 12 바이트의 표식만 본다)
	//==============================================================================
	/**
	 * @param { Uint8Array } bytes 볼 바이트.
	 * @returns { boolean } KTX2 의 표식으로 시작하면 참.
	 */
	static isCompressedTextureBytes(bytes) {
		return bytes.length >= KTX2_IDENTIFIER.length && KTX2_IDENTIFIER.every((value, index) => bytes[index] === value);
	}

	//==============================================================================
	// KTX2 바이트 읽기. (정적, 머리와 단계 표, 데이터 꼴 설명, 메타 자료를 살피고 단계를 나눈다, 그림을 풀지 않는다)
	// - 초압축이 없으면 단계의 바이트는 받은 바이트를 그대로 가리킨다. (베끼지 않는다, 받은 바이트를 고치지 않는다)
	//==============================================================================
	/**
	 * @param { Uint8Array } bytes KTX2 파일의 바이트.
	 * @returns { Promise<CompressedTexture> } 읽은 압축 텍스처. (잘렸거나 틀렸거나 받지 않는 꼴이면 까닭을 담은 오류로 거절된다)
	 * @example <caption>KTX2 를 읽어 크기와 단계 보기</caption>
	 * import { CompressedTexture } from "./vanilla.js";
	 * try {
	 * 	const response = await fetch("assets/rock.bc7.ktx2");
	 * 	const compressedTexture = await CompressedTexture.createFromBytes(new Uint8Array(await response.arrayBuffer()));
	 * 	console.log(compressedTexture.getWidth(), compressedTexture.getHeight(), compressedTexture.getLevelCount());
	 * }
	 * catch (error) {
	 * 	console.warn(error.message);
	 * }
	 */
	static async createFromBytes(bytes) {
		if (!CompressedTexture.isCompressedTextureBytes(bytes)) {
			throw new System.Error("CompressedTexture: KTX2 파일이 아니다");
		}
		if (bytes.length < KTX2_HEADER_BYTE_COUNT) {
			throw new System.Error("CompressedTexture: 머리가 잘렸다");
		}
		const dataView = new System.DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
		const vulkanFormat = dataView.getUint32(12, true);
		const width = dataView.getUint32(20, true);
		const height = dataView.getUint32(24, true);
		const depth = dataView.getUint32(28, true);
		const layerCount = dataView.getUint32(32, true);
		const faceCount = dataView.getUint32(36, true);
		const levelCount = dataView.getUint32(40, true);
		const supercompressionScheme = dataView.getUint32(44, true);

		// 자리와 길이로 바이트를 자른다. (8 바이트 수는 안전한 정수를 넘으면 파일 밖이다)
		const readRange = (offset, byteCount, name) => {
			if (offset + byteCount > bytes.length) {
				throw new System.Error(`CompressedTexture: ${name} 잘렸다`);
			}
			return bytes.subarray(offset, offset + byteCount);
		};

		// 데이터 꼴 설명. (Basis 인지 알리려고 꼴보다 먼저 읽는다)
		const descriptorBytes = readRange(dataView.getUint32(48, true), dataView.getUint32(52, true), "데이터 꼴 설명이");
		const descriptorView = new System.DataView(descriptorBytes.buffer, descriptorBytes.byteOffset, descriptorBytes.byteLength);
		if (descriptorBytes.length < 4 + DATA_FORMAT_BLOCK_BYTE_COUNT || descriptorView.getUint32(0, true) !== descriptorBytes.length || descriptorView.getUint32(4, true) !== 0) {
			throw new System.Error("CompressedTexture: 데이터 꼴 설명이 틀렸다");
		}
		const colorModel = descriptorView.getUint8(12);
		const isAlphaPremultiplied = (descriptorView.getUint8(15) & DATA_FORMAT_FLAG_ALPHA_PREMULTIPLIED) !== 0;

		// 꼴과 초압축.
		if (supercompressionScheme === KTX2_SCHEME_BASIS_LZ || (vulkanFormat === 0 && (colorModel === DATA_FORMAT_MODEL_ETC1S || colorModel === DATA_FORMAT_MODEL_UASTC))) {
			throw new System.Error("CompressedTexture: Basis Universal 은 받지 않는다 (ktx transcode 로 bc7, astc, etc-rgba 같은 GPU 꼴로 바꾼 파일을 쓴다)");
		}
		if (supercompressionScheme === KTX2_SCHEME_ZSTANDARD) {
			throw new System.Error("CompressedTexture: Zstandard 초압축은 받지 않는다 (초압축 없이 두거나 zlib 으로 만든 파일을 쓴다)");
		}
		if (supercompressionScheme !== KTX2_SCHEME_NONE && supercompressionScheme !== KTX2_SCHEME_ZLIB) {
			throw new System.Error(`CompressedTexture: 모르는 초압축이다 (${supercompressionScheme})`);
		}
		let format = null;
		let formatInfo = null;
		for (const [candidateFormat, candidateInfo] of FORMAT_INFO_TABLE) {
			if (vulkanFormat !== 0 && (candidateInfo.vulkanFormat === vulkanFormat || candidateInfo.vulkanColorFormat === vulkanFormat)) {
				format = candidateFormat;
				formatInfo = candidateInfo;
			}
		}
		if (format === null) {
			throw new System.Error(`CompressedTexture: 받지 않는 꼴이다 (VkFormat ${vulkanFormat})`);
		}

		// 텍스처의 종류와 크기.
		if (depth !== 0 || layerCount !== 0 || faceCount !== 1) {
			throw new System.Error("CompressedTexture: 3D, 배열, 큐브맵은 받지 않는다");
		}
		if (width === 0 || height === 0) {
			throw new System.Error(`CompressedTexture: 크기가 틀렸다 (${width} x ${height})`);
		}
		if (formatInfo.blockWidth > 1 && formatInfo.extensionName !== EXTENSION_ETC && formatInfo.extensionName !== EXTENSION_ASTC && (width % 4 !== 0 || height % 4 !== 0)) {
			throw new System.Error(`CompressedTexture: BC 는 너비와 높이가 4 의 배수여야 한다 (${width} x ${height})`);
		}
		const maximumLevelCount = System.Math.floor(System.Math.log2(System.Math.max(width, height))) + 1;
		if (levelCount < 1 || levelCount > maximumLevelCount) {
			throw new System.Error(`CompressedTexture: 밉맵 단계 수가 틀렸다 (${levelCount}, 많아야 ${maximumLevelCount})`);
		}

		// 메타 자료.
		const keyValueBytes = readRange(dataView.getUint32(56, true), dataView.getUint32(60, true), "메타 자료가");
		const orientation = findKeyValueText(keyValueBytes, "KTXorientation") ?? "rd";
		if (orientation !== "rd" && orientation !== "ru") {
			throw new System.Error(`CompressedTexture: 받지 않는 방향이다 (KTXorientation ${orientation})`);
		}
		const swizzle = findKeyValueText(keyValueBytes, "KTXswizzle") ?? "rgba";
		if (!isIdentitySwizzle(swizzle, formatInfo.channelCount)) {
			throw new System.Error(`CompressedTexture: 채널 바꾸기는 받지 않는다 (KTXswizzle ${swizzle}, 채널을 옮긴 뒤 누른 파일을 쓴다)`);
		}

		// 단계 표.
		readRange(KTX2_HEADER_BYTE_COUNT, levelCount * KTX2_LEVEL_INDEX_BYTE_COUNT, "단계 표가");
		const levelBytesList = [];
		for (let level = 0; level < levelCount; ++level) {
			const indexOffset = KTX2_HEADER_BYTE_COUNT + level * KTX2_LEVEL_INDEX_BYTE_COUNT;
			const byteOffset = System.Number(dataView.getBigUint64(indexOffset, true));
			const byteCount = System.Number(dataView.getBigUint64(indexOffset + 8, true));
			const uncompressedByteCount = System.Number(dataView.getBigUint64(indexOffset + 16, true));
			const expectedByteCount = computeLevelByteCount(formatInfo, System.Math.max(1, width >>> level), System.Math.max(1, height >>> level));
			if (uncompressedByteCount !== expectedByteCount || (supercompressionScheme === KTX2_SCHEME_NONE && byteCount !== expectedByteCount)) {
				throw new System.Error(`CompressedTexture: ${level} 단계의 크기가 틀렸다 (${uncompressedByteCount} 바이트, 맞는 값 ${expectedByteCount})`);
			}
			let levelBytes = readRange(byteOffset, byteCount, `${level} 단계가`);
			if (supercompressionScheme === KTX2_SCHEME_ZLIB) {
				try {
					levelBytes = await inflateBytes(levelBytes, expectedByteCount);
				}
				catch (error) {
					throw new System.Error(`CompressedTexture: ${level} 단계의 zlib 을 풀지 못했다`);
				}
			}
			levelBytesList.push(levelBytes);
		}
		return new CompressedTexture(format, width, height, levelBytesList, vulkanFormat === formatInfo.vulkanColorFormat, orientation === "ru", isAlphaPremultiplied);
	}

	//==============================================================================
	// 기기가 받는 꼴인지. (정적, 그 꼴의 WebGL 확장이 있는지 묻는다)
	// - BC1 과 BC3 은 sRGB 확장까지 있어야 받는 것으로 친다. (같은 꼴을 색과 자료 둘 다에 쓸 수 있게) ASTC 는 LDR 프로필이 있어야 한다.
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext 물어볼 컨텍스트.
	 * @param { string } format 꼴. (CompressedTextureFormat)
	 * @returns { boolean } 올려서 그릴 수 있으면 참.
	 */
	static isFormatSupported(webGL2RenderingContext, format) {
		const formatInfo = FORMAT_INFO_TABLE.get(format);
		if (formatInfo === undefined) {
			return false;
		}
		if (formatInfo.extensionName === EXTENSION_NONE) {
			return true;
		}
		const extension = webGL2RenderingContext.getExtension(formatInfo.extensionName);
		if (!extension) {
			return false;
		}
		if (formatInfo.extensionName === EXTENSION_S3TC) {
			return !!webGL2RenderingContext.getExtension(EXTENSION_S3TC_SRGB);
		}
		if (formatInfo.extensionName === EXTENSION_ASTC && typeof extension.getSupportedProfiles === "function") {
			return extension.getSupportedProfiles().includes("ldr");
		}
		return true;
	}

	//==============================================================================
	// 기기가 받는 첫 번째 꼴 고르기. (정적, 게임이 꼴마다 준비한 파일 가운데 무엇을 받을지 정한다)
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext 물어볼 컨텍스트.
	 * @param { string[] } formatList 바라는 차례의 꼴. (CompressedTextureFormat)
	 * @returns { string | null } 받는 첫 번째 꼴. (하나도 받지 않으면 null)
	 */
	static selectFormat(webGL2RenderingContext, formatList) {
		return formatList.find((format) => CompressedTexture.isFormatSupported(webGL2RenderingContext, format)) ?? null;
	}

	//==============================================================================
	// 꼴 반환.
	//==============================================================================
	/**
	 * @returns { string } 꼴. (CompressedTextureFormat)
	 */
	getFormat() {
		return this.#format;
	}

	//==============================================================================
	// 너비 반환.
	//==============================================================================
	/**
	 * @returns { number } 너비. (픽셀, 0 단계)
	 */
	getWidth() {
		return this.#width;
	}

	//==============================================================================
	// 높이 반환.
	//==============================================================================
	/**
	 * @returns { number } 높이. (픽셀, 0 단계)
	 */
	getHeight() {
		return this.#height;
	}

	//==============================================================================
	// 누르지 않은 꼴인지. (rgba16Float, 압축 텍스처 부르기가 아니라 보통 텍스처로 올린다)
	//==============================================================================
	/**
	 * @returns { boolean } 누르지 않은 꼴이면 참.
	 */
	isUncompressed() {
		return FORMAT_INFO_TABLE.get(this.#format).extensionName === EXTENSION_NONE;
	}

	//==============================================================================
	// 밉맵 단계 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 파일에 든 단계 수. (1 이면 밉맵이 없다)
	 */
	getLevelCount() {
		return this.#levelBytesList.length;
	}

	//==============================================================================
	// 단계 하나의 블록 바이트 반환.
	//==============================================================================
	/**
	 * @param { number } level 단계. (0 이 가장 크다)
	 * @returns { Uint8Array | null } 블록 바이트. (베끼지 않은 것이라 고치지 않는다, 없는 단계면 null)
	 */
	getLevelBytes(level) {
		return this.#levelBytesList[level] ?? null;
	}

	//==============================================================================
	// GPU 에 올렸을 때의 바이트 수 반환. (모든 단계의 합, 같은 크기의 RGBA8 은 화소마다 4 바이트다)
	//==============================================================================
	/**
	 * @returns { number } 바이트 수.
	 */
	getByteCount() {
		return this.#levelBytesList.reduce((sum, levelBytes) => sum + levelBytes.length, 0);
	}

	//==============================================================================
	// 파일에 sRGB 색으로 적혔는지. (올릴 때의 색 공간은 쓰는 쪽의 isColorData 가 정한다)
	//==============================================================================
	/**
	 * @returns { boolean } SRGB 꼴이면 참. (노멀이나 마스크 같은 자료면 거짓)
	 */
	isColorData() {
		return this.#isColorData;
	}

	//==============================================================================
	// 아래 줄부터 든 파일인지. (KTXorientation 이 ru, 첫 줄이 V 0 이다)
	//==============================================================================
	/**
	 * @returns { boolean } 아래 줄부터 들었으면 참. (보통은 위 줄부터라 거짓)
	 */
	isBottomUp() {
		return this.#isBottomUp;
	}

	//==============================================================================
	// 미리 곱한 알파인지.
	//==============================================================================
	/**
	 * @returns { boolean } 색에 알파가 미리 곱해져 있으면 참. (처음에는 파일의 표시)
	 */
	isAlphaPremultiplied() {
		return this.#isAlphaPremultiplied;
	}

	//==============================================================================
	// 미리 곱한 알파인지 바로잡기. (불투명한 그림이라 어느 쪽이든 같거나, 만든 도구가 파일에 표시를 남기지 않았을 때)
	// - 바이트는 바꾸지 않는다. 정말 곧은 알파인 그림을 참으로 두고 2D 에 쓰면 반투명 자리가 밝게 나온다.
	//==============================================================================
	/**
	 * @param { boolean } isAlphaPremultiplied 미리 곱한 알파로 볼지.
	 */
	setAlphaPremultiplied(isAlphaPremultiplied) {
		this.#isAlphaPremultiplied = isAlphaPremultiplied === true;
	}

	//==============================================================================
	// 2D 그림으로 쓰기. (Sprite, UIImageView, Graphic.drawImage 가 받는 그림, 부를 때마다 같은 객체)
	// - 곧은 알파인 파일과 아래 줄부터 든 파일은 받지 않는다. (2D 는 미리 곱한 알파로 합성하고 위 줄부터 읽는다)
	//==============================================================================
	/**
	 * @returns { CompressedImage } 그림. (2D 로 쓸 수 없는 파일이면 까닭을 담아 던진다)
	 */
	getImage() {
		if (this.#isBottomUp) {
			throw new System.Error("CompressedTexture: 아래 줄부터 든 파일은 2D 그림으로 쓸 수 없다 (위 줄부터 든 파일을 쓴다, KTXorientation rd)");
		}
		if (FORMAT_INFO_TABLE.get(this.#format).alphaKind === ALPHA_FULL && !this.#isAlphaPremultiplied) {
			throw new System.Error("CompressedTexture: 곧은 알파라 2D 그림으로 쓸 수 없다 (알파를 미리 곱해 만든 파일을 쓴다, 곱했는데 표시가 없거나 불투명한 그림이면 setAlphaPremultiplied 로 알린다)");
		}
		if (this.#image === null) {
			this.#image = new CompressedImage(this);
		}
		return this.#image;
	}

	//==============================================================================
	// 3D 재질이 읽을 수 있는지 살피기. (3D 재질은 곧은 알파를 읽는다)
	//==============================================================================
	/**
	 * @private
	 */
	checkSurfaceAlpha() {
		if (FORMAT_INFO_TABLE.get(this.#format).alphaKind === ALPHA_FULL && this.#isAlphaPremultiplied) {
			throw new System.Error("CompressedTexture: 미리 곱한 알파라 3D 재질로 쓸 수 없다 (곧은 알파로 만든 파일을 쓴다, 불투명한 그림이면 setAlphaPremultiplied 로 알린다)");
		}
	}

	//==============================================================================
	// 지금 묶인 TEXTURE_2D 에 모든 단계 올리기. (셰이더를 직접 쓰는 게임의 텍스처, 거르기와 감싸기는 부른 쪽이 건다)
	// - TEXTURE_MAX_LEVEL 을 파일의 단계 수에 맞춘다. (끝까지 들지 않은 밉맵도 온전한 텍스처가 되게)
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext 텍스처를 묶은 컨텍스트.
	 * @param { boolean } isColorData 참이면 sRGB 형식으로 올려 GPU 가 선형으로 풀어 읽는다. (BC4 와 BC5 는 sRGB 형식이 없어 던진다)
	 * @example <caption>직접 지은 텍스처에 올리기</caption>
	 * import { CompressedTexture } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const response = await fetch("assets/rock.bc7.ktx2");
	 * if (response.ok) {
	 * 	const compressedTexture = await CompressedTexture.createFromBytes(new Uint8Array(await response.arrayBuffer()));
	 * 	if (CompressedTexture.isFormatSupported(webGL2RenderingContext, compressedTexture.getFormat())) {
	 * 		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.createTexture());
	 * 		compressedTexture.uploadToBoundTexture(webGL2RenderingContext, compressedTexture.isColorData());
	 * 	}
	 * }
	 */
	uploadToBoundTexture(webGL2RenderingContext, isColorData) {
		const { internalFormat, isTwoChannel } = this.readUploadFormat(webGL2RenderingContext, isColorData);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MAX_LEVEL, this.#levelBytesList.length - 1);
		this.#levelBytesList.forEach((levelBytes, level) => {
			const levelWidth = System.Math.max(1, this.#width >>> level);
			const levelHeight = System.Math.max(1, this.#height >>> level);
			if (this.isUncompressed()) {
				// 반 정밀도 실수는 2 바이트 자리에 맞춘 배열로 올린다. (파일 안의 자리가 홀수면 베낀다)
				const isAligned = levelBytes.byteOffset % 2 === 0;
				const halfFloats = new System.Uint16Array(isAligned ? levelBytes.buffer : levelBytes.slice().buffer, isAligned ? levelBytes.byteOffset : 0, levelBytes.byteLength / 2);
				webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, level, internalFormat, levelWidth, levelHeight, 0, webGL2RenderingContext.RGBA, webGL2RenderingContext.HALF_FLOAT, halfFloats);
				return;
			}
			webGL2RenderingContext.compressedTexImage2D(webGL2RenderingContext.TEXTURE_2D, level, internalFormat, levelWidth, levelHeight, 0, levelBytes);
		});
		if (isTwoChannel) {
			markTwoChannelTexture(webGL2RenderingContext.getParameter(webGL2RenderingContext.TEXTURE_BINDING_2D));
		}
	}

	//==============================================================================
	// 올릴 GL 형식과 블록의 꼴 읽기. (기기가 받지 않거나, 색으로 읽을 수 없거나, 기기 한도보다 크면 던진다)
	//==============================================================================
	/**
	 * @private
	 * @param { WebGL2RenderingContext } webGL2RenderingContext 올릴 컨텍스트.
	 * @param { boolean } isColorData 참이면 sRGB 형식.
	 * @returns { { internalFormat: number, blockWidth: number, blockHeight: number, blockByteCount: number, sizeStep: number, isTwoChannel: boolean } } 형식. (sizeStep 은 맨 위 단계의 너비와 높이가 이 배수여야 하는 수)
	 */
	readUploadFormat(webGL2RenderingContext, isColorData) {
		const formatInfo = FORMAT_INFO_TABLE.get(this.#format);
		if (!CompressedTexture.isFormatSupported(webGL2RenderingContext, this.#format)) {
			throw new System.Error(`CompressedTexture: 이 기기가 받지 않는 꼴이다 (${this.#format}, CompressedTexture.selectFormat 으로 받는 꼴을 고른다)`);
		}
		const internalFormat = isColorData ? formatInfo.colorInternalFormat : formatInfo.internalFormat;
		if (internalFormat === 0) {
			throw new System.Error(`CompressedTexture: ${this.#format} 은 색으로 읽을 수 없다 (sRGB 형식이 없다, isColorData 를 false 로 준다)`);
		}
		const maximumTextureSize = webGL2RenderingContext.getParameter(webGL2RenderingContext.MAX_TEXTURE_SIZE);
		if (this.#width > maximumTextureSize || this.#height > maximumTextureSize) {
			throw new System.Error(`CompressedTexture: 기기의 텍스처 한도보다 크다 (${this.#width} x ${this.#height}, 한도 ${maximumTextureSize})`);
		}
		const isBlockSized = formatInfo.blockWidth > 1 && formatInfo.extensionName !== EXTENSION_ETC && formatInfo.extensionName !== EXTENSION_ASTC;
		return { internalFormat: internalFormat, blockWidth: formatInfo.blockWidth, blockHeight: formatInfo.blockHeight, blockByteCount: formatInfo.blockByteCount, sizeStep: isBlockSized ? 4 : 1, isTwoChannel: formatInfo.channelCount === 2 };
	}
}
