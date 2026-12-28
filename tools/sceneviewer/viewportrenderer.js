//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { createSceneGeometry } from "../../src/graphics3d/scene3dsettings.js";
import { SkinnedModelRenderer } from "../../src/graphics3d/skinnedmodelrenderer.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const GRID_VERTEXSHADER_SOURCE = `#version 300 es
uniform mat4 viewProjectionMatrix;
uniform vec4 gridArea; // 가운데 x, z, 반지름, 칸.
out vec2 worldPosition;
void main() {
	vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
	worldPosition = gridArea.xy + corner * gridArea.z;
	gl_Position = viewProjectionMatrix * vec4(worldPosition.x, 0.0, worldPosition.y, 1.0);
}
`;
const GRID_FRAGMENTSHADER_SOURCE = `#version 300 es
precision highp float;
uniform vec4 gridArea;
uniform vec4 lineColor;
in vec2 worldPosition;
out vec4 outputColor;
float readLine(float size, float width) {
	vec2 coordinate = worldPosition / size;
	vec2 derivative = max(fwidth(coordinate), 1e-6);
	vec2 distanceToLine = abs(fract(coordinate - 0.5) - 0.5) / derivative;
	vec2 amount = clamp(width + 0.5 - distanceToLine, 0.0, 1.0) * clamp(1.4 - derivative * 4.0, 0.0, 1.0);
	return max(amount.x, amount.y);
}
void main() {
	float fade = 1.0 - smoothstep(0.35, 1.0, length(worldPosition - gridArea.xy) / gridArea.z);
	float amount = max(readLine(gridArea.w, 0.5) * 0.45, readLine(gridArea.w * 10.0, 0.5));
	vec4 color = vec4(lineColor.rgb, lineColor.a * amount);
	vec2 axisDistance = abs(worldPosition) / max(fwidth(worldPosition), 1e-6);
	float axisX = clamp(1.5 - axisDistance.y, 0.0, 1.0);
	float axisZ = clamp(1.5 - axisDistance.x, 0.0, 1.0);
	color = mix(color, vec4(0.90, 0.34, 0.43, 0.85), axisX);
	color = mix(color, vec4(0.29, 0.56, 0.89, 0.85), axisZ * (1.0 - axisX));
	outputColor = vec4(color.rgb, color.a * fade);
}
`;
const FLAT_VERTEXSHADER_SOURCE = `#version 300 es
layout(location = 0) in vec3 vertexPosition;
uniform mat4 viewProjectionMatrix;
uniform mat4 modelMatrix;
void main() {
	gl_Position = viewProjectionMatrix * modelMatrix * vec4(vertexPosition, 1.0);
}
`;
// 그려진 면과 겹치는 선이 끊기지 않게 눈 쪽으로 조금 당긴다. (화면의 자리는 그대로)
const SHAPE_VERTEXSHADER_SOURCE = `#version 300 es
layout(location = 0) in vec3 vertexPosition;
uniform mat4 viewProjectionMatrix;
uniform mat4 modelMatrix;
uniform vec3 eyePosition;
void main() {
	vec3 worldPosition = (modelMatrix * vec4(vertexPosition, 1.0)).xyz;
	bool isPerspective = viewProjectionMatrix[0][3] != 0.0 || viewProjectionMatrix[1][3] != 0.0 || viewProjectionMatrix[2][3] != 0.0;
	gl_Position = viewProjectionMatrix * vec4(isPerspective ? mix(eyePosition, worldPosition, 0.997) : worldPosition, 1.0);
	gl_Position.z -= isPerspective ? 0.0 : 0.0005;
}
`;
const FLAT_FRAGMENTSHADER_SOURCE = `#version 300 es
precision mediump float;
uniform vec4 flatColor;
out vec4 outputColor;
void main() {
	outputColor = flatColor;
}
`;
const EDGE_VERTEXSHADER_SOURCE = `#version 300 es
void main() {
	gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0, 0.0, 1.0);
}
`;
const EDGE_FRAGMENTSHADER_SOURCE = `#version 300 es
precision mediump float;
uniform sampler2D maskTexture;
uniform float edgeWidth;
out vec4 outputColor;
void main() {
	ivec2 size = textureSize(maskTexture, 0);
	ivec2 pixel = ivec2(gl_FragCoord.xy);
	vec2 center = texelFetch(maskTexture, clamp(pixel, ivec2(0), size - 1), 0).rg;
	int radius = int(ceil(edgeWidth)) + 1;
	vec2 nearest = vec2(0.0);
	for (int y = -radius; y <= radius; ++y) {
		for (int x = -radius; x <= radius; ++x) {
			float reach = clamp(edgeWidth + 0.5 - length(vec2(x, y)), 0.0, 1.0);
			nearest = max(nearest, texelFetch(maskTexture, clamp(pixel + ivec2(x, y), ivec2(0), size - 1), 0).rg * reach);
		}
	}
	vec2 edge = nearest * (1.0 - center);
	edge.g *= 1.0 - max(center.r, edge.r);
	float amount = max(edge.r, edge.g * 0.7);
	if (amount < 0.004) {
		discard;
	}
	outputColor = vec4(edge.r > edge.g ? vec3(1.0, 0.76, 0.28) : vec3(0.62, 0.78, 1.0), amount);
}
`;
const TERRAIN_MESH_LIMIT = 8; // 테두리와 뼈대 선에 쓰는 지형의 버퍼 수. (고칠 때마다 새 자리라 오래된 것부터 지운다)
const HIDDEN_SHAPE_OPACITY = 0.16; // 장면에 가린 충돌 선의 진하기.
const SELECTED_COLOR = [1, 0, 0, 1]; // 가림 그림의 빨강 칸은 고른 것, 초록 칸은 그 자식.
const CHILD_COLOR = [0, 1, 0, 1];


//==============================================================================
// 씬 화면 위의 편집용 그리기. (바닥 격자, 고른 물체의 테두리, 뼈대 선)
// - 엔진의 그리기에는 손대지 않고 같은 컨텍스트에 따로 그린다. 그래서 저장하는 씬과 그림 내려받기에는 들지 않는다.
//==============================================================================
export class ViewportRenderer {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { Map<string, WebGLProgram> } */ #programTable;
	/** @private @type { Map<string, object> } */ #meshTable; // 도형의 값 → 올린 버퍼.
	/** @private @type { Map<object, object> } */ #terrainMeshTable; // 지형의 성긴 격자 → 올린 버퍼.
	/** @private @type { Map<number, object> } */ #terrainIndexTable; // 한 변의 칸 수 → 세모와 모서리의 번호 버퍼.
	/** @private @type { SkinnedModelRenderer | null } */ #modelRenderer; // 처음 쓸 때 짓는다.
	/** @private @type { WebGLVertexArrayObject } */ #emptyVertexArray;
	/** @private @type { object | null } */ #maskTarget; // { framebuffer, texture, width, height }.
	/** @private @type { Map<Float32Array, object> } */ #shapeTable; // 충돌 모양과 길 찾기 메시의 꼭짓점 → 올린 버퍼. (한 프레임 쓰지 않으면 지운다)

	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - 렌더링 컨텍스트.
	 */
	constructor(webGL2RenderingContext) {
		this.#webGL2RenderingContext = webGL2RenderingContext;
		this.#programTable = new System.Map();
		this.#meshTable = new System.Map();
		this.#terrainMeshTable = new System.Map();
		this.#terrainIndexTable = new System.Map();
		this.#modelRenderer = null;
		this.#emptyVertexArray = webGL2RenderingContext.createVertexArray();
		this.#maskTarget = null;
		this.#shapeTable = new System.Map();
	}

	//==============================================================================
	// 셰이더 프로그램. (처음 쓸 때 짓는다)
	//==============================================================================
	#useProgram(name, vertexSource, fragmentSource) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		let program = this.#programTable.get(name);
		if (program === undefined) {
			program = webGL2RenderingContext.createProgram();
			for (const [type, source] of [[webGL2RenderingContext.VERTEX_SHADER, vertexSource], [webGL2RenderingContext.FRAGMENT_SHADER, fragmentSource]]) {
				const shader = webGL2RenderingContext.createShader(type);
				webGL2RenderingContext.shaderSource(shader, source);
				webGL2RenderingContext.compileShader(shader);
				webGL2RenderingContext.attachShader(program, shader);
				webGL2RenderingContext.deleteShader(shader);
			}
			webGL2RenderingContext.linkProgram(program);
			if (!webGL2RenderingContext.getProgramParameter(program, webGL2RenderingContext.LINK_STATUS)) {
				throw new System.Error(`${name}: ${webGL2RenderingContext.getProgramInfoLog(program)}`);
			}
			this.#programTable.set(name, program);
		}
		webGL2RenderingContext.useProgram(program);
		return (uniformName) => webGL2RenderingContext.getUniformLocation(program, uniformName);
	}

	//==============================================================================
	// 그릴 자리를 캔버스 전체로. (후처리가 없는 씬 위에 덧그리기 전)
	//==============================================================================
	setViewportSize(width, height) {
		this.#webGL2RenderingContext.viewport(0, 0, width, height);
	}

	//==============================================================================
	// 바닥 격자. (장면의 깊이에 가린다, 지금 묶인 프레임버퍼에)
	//==============================================================================
	/**
	 * @param { object } frame - 보는 카메라. (viewProjection, target, distance)
	 * @param { number } cellSize - 칸의 크기.
	 * @param { boolean } isDark - 바탕이 어두운지. (선의 색)
	 */
	drawGrid(frame, cellSize, isDark) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		// 멀어지면 칸이 뭉개지지 않게 열 배씩 키운다.
		const visibleSize = frame.distance * 0.02;
		const drawnCellSize = cellSize * System.Math.pow(10, System.Math.max(0, System.Math.ceil(System.Math.log10(visibleSize / cellSize))));
		const radius = System.Math.max(drawnCellSize * 60, frame.distance * 4);
		const readLocation = this.#useProgram("grid", GRID_VERTEXSHADER_SOURCE, GRID_FRAGMENTSHADER_SOURCE);
		webGL2RenderingContext.uniformMatrix4fv(readLocation("viewProjectionMatrix"), false, frame.viewProjection);
		webGL2RenderingContext.uniform4f(readLocation("gridArea"), frame.target[0], frame.target[2], radius, drawnCellSize);
		webGL2RenderingContext.uniform4fv(readLocation("lineColor"), isDark ? [0.78, 0.78, 0.8, 0.3] : [0.1, 0.1, 0.12, 0.34]);
		webGL2RenderingContext.enable(webGL2RenderingContext.DEPTH_TEST);
		webGL2RenderingContext.depthFunc(webGL2RenderingContext.LEQUAL);
		webGL2RenderingContext.depthMask(false);
		webGL2RenderingContext.disable(webGL2RenderingContext.CULL_FACE);
		this.#enableBlend();
		webGL2RenderingContext.enable(webGL2RenderingContext.POLYGON_OFFSET_FILL);
		webGL2RenderingContext.polygonOffset(-1, -4);
		webGL2RenderingContext.bindVertexArray(this.#emptyVertexArray);
		webGL2RenderingContext.drawArrays(webGL2RenderingContext.TRIANGLE_STRIP, 0, 4);
		webGL2RenderingContext.bindVertexArray(null);
		webGL2RenderingContext.disable(webGL2RenderingContext.POLYGON_OFFSET_FILL);
		webGL2RenderingContext.polygonOffset(0, 0);
		webGL2RenderingContext.disable(webGL2RenderingContext.BLEND);
		webGL2RenderingContext.depthMask(true);
	}

	#enableBlend() {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		webGL2RenderingContext.enable(webGL2RenderingContext.BLEND);
		webGL2RenderingContext.blendEquation(webGL2RenderingContext.FUNC_ADD);
		webGL2RenderingContext.blendFuncSeparate(webGL2RenderingContext.SRC_ALPHA, webGL2RenderingContext.ONE_MINUS_SRC_ALPHA, webGL2RenderingContext.ONE, webGL2RenderingContext.ONE_MINUS_SRC_ALPHA);
	}

	//==============================================================================
	// 충돌 모양과 길 찾기 메시. (지금 묶인 프레임버퍼에, 장면에 가린 선은 옅게)
	//==============================================================================
	/**
	 * @param { Array<object> } itemList - { positions (세 수씩), matrix, color, isFilled (세모로, 아니면 두 점씩 선으로) }.
	 * @param { object } frame - 보는 카메라. ({ viewProjection, eye })
	 * @param { boolean } isDepthUsed - 장면의 깊이에 가리는지. (뼈대 선 보기에는 깊이가 없다)
	 */
	drawShapes(itemList, frame, isDepthUsed) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const usedSet = new System.Set(itemList.map((item) => item.positions));
		for (const [positions, entry] of this.#shapeTable) {
			if (!usedSet.has(positions)) {
				webGL2RenderingContext.deleteVertexArray(entry.vertexArray);
				webGL2RenderingContext.deleteBuffer(entry.buffer);
				this.#shapeTable.delete(positions);
			}
		}
		if (itemList.length === 0) {
			return;
		}
		const readLocation = this.#useProgram("shape", SHAPE_VERTEXSHADER_SOURCE, FLAT_FRAGMENTSHADER_SOURCE);
		webGL2RenderingContext.uniformMatrix4fv(readLocation("viewProjectionMatrix"), false, new System.Float32Array(frame.viewProjection));
		webGL2RenderingContext.uniform3fv(readLocation("eyePosition"), frame.eye);
		const matrixLocation = readLocation("modelMatrix");
		const colorLocation = readLocation("flatColor");
		webGL2RenderingContext.disable(webGL2RenderingContext.CULL_FACE);
		webGL2RenderingContext.depthMask(false);
		this.#enableBlend();
		const drawPass = (opacity, isLineOnly) => {
			for (const item of itemList) {
				if (isLineOnly && item.isFilled) {
					continue;
				}
				const entry = this.#readShape(item.positions);
				webGL2RenderingContext.uniformMatrix4fv(matrixLocation, false, item.matrix);
				webGL2RenderingContext.uniform4f(colorLocation, item.color[0], item.color[1], item.color[2], item.color[3] * opacity);
				webGL2RenderingContext.bindVertexArray(entry.vertexArray);
				webGL2RenderingContext.drawArrays(item.isFilled ? webGL2RenderingContext.TRIANGLES : webGL2RenderingContext.LINES, 0, entry.vertexCount);
			}
		};
		if (isDepthUsed) {
			webGL2RenderingContext.enable(webGL2RenderingContext.DEPTH_TEST);
			webGL2RenderingContext.depthFunc(webGL2RenderingContext.GREATER);
			drawPass(HIDDEN_SHAPE_OPACITY, true);
			webGL2RenderingContext.depthFunc(webGL2RenderingContext.LEQUAL);
		}
		else {
			webGL2RenderingContext.disable(webGL2RenderingContext.DEPTH_TEST);
		}
		drawPass(1, false);
		webGL2RenderingContext.bindVertexArray(null);
		webGL2RenderingContext.disable(webGL2RenderingContext.BLEND);
		webGL2RenderingContext.depthMask(true);
	}

	#readShape(positions) {
		let entry = this.#shapeTable.get(positions);
		if (entry === undefined) {
			const webGL2RenderingContext = this.#webGL2RenderingContext;
			entry = { vertexArray: webGL2RenderingContext.createVertexArray(), buffer: webGL2RenderingContext.createBuffer(), vertexCount: positions.length / 3 };
			webGL2RenderingContext.bindVertexArray(entry.vertexArray);
			webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, entry.buffer);
			webGL2RenderingContext.bufferData(webGL2RenderingContext.ARRAY_BUFFER, positions, webGL2RenderingContext.STATIC_DRAW);
			webGL2RenderingContext.enableVertexAttribArray(0);
			webGL2RenderingContext.vertexAttribPointer(0, 3, webGL2RenderingContext.FLOAT, false, 0, 0);
			webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, null);
			this.#shapeTable.set(positions, entry);
		}
		return entry;
	}

	//==============================================================================
	// 도형의 버퍼. (같은 값의 도형은 나눠 쓴다)
	//==============================================================================
	#readMesh(mesh) {
		const key = System.JSON.stringify(mesh);
		let entry = this.#meshTable.get(key);
		if (entry !== undefined) {
			return entry;
		}
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const { positions, indices } = createSceneGeometry(mesh);
		const vertexArray = webGL2RenderingContext.createVertexArray();
		webGL2RenderingContext.bindVertexArray(vertexArray);
		const positionBuffer = webGL2RenderingContext.createBuffer();
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, positionBuffer);
		webGL2RenderingContext.bufferData(webGL2RenderingContext.ARRAY_BUFFER, new System.Float32Array(positions), webGL2RenderingContext.STATIC_DRAW);
		webGL2RenderingContext.enableVertexAttribArray(0);
		webGL2RenderingContext.vertexAttribPointer(0, 3, webGL2RenderingContext.FLOAT, false, 0, 0);
		const edgeList = readEdgeIndices(indices);
		const indexBuffer = webGL2RenderingContext.createBuffer();
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ELEMENT_ARRAY_BUFFER, indexBuffer);
		webGL2RenderingContext.bufferData(webGL2RenderingContext.ELEMENT_ARRAY_BUFFER, new System.Uint32Array([...indices, ...edgeList]), webGL2RenderingContext.STATIC_DRAW);
		webGL2RenderingContext.bindVertexArray(null);
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, null);
		entry = { vertexArray: vertexArray, triangleIndexCount: indices.length, edgeIndexCount: edgeList.length, bufferList: [positionBuffer, indexBuffer] };
		if (this.#meshTable.size > 200) {
			this.#clearMeshes(); // 값을 끌어 고치는 동안 생긴 것들.
		}
		this.#meshTable.set(key, entry);
		return entry;
	}

	//==============================================================================
	// 지형의 성긴 격자의 버퍼. (번호는 칸 수가 같으면 나눠 쓴다)
	//==============================================================================
	#readTerrainMesh(geometry) {
		let entry = this.#terrainMeshTable.get(geometry);
		if (entry !== undefined) {
			return entry;
		}
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const indexEntry = this.#readTerrainIndices(geometry.cellCount);
		const vertexArray = webGL2RenderingContext.createVertexArray();
		webGL2RenderingContext.bindVertexArray(vertexArray);
		const positionBuffer = webGL2RenderingContext.createBuffer();
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, positionBuffer);
		webGL2RenderingContext.bufferData(webGL2RenderingContext.ARRAY_BUFFER, geometry.positions, webGL2RenderingContext.STATIC_DRAW);
		webGL2RenderingContext.enableVertexAttribArray(0);
		webGL2RenderingContext.vertexAttribPointer(0, 3, webGL2RenderingContext.FLOAT, false, 0, 0);
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ELEMENT_ARRAY_BUFFER, indexEntry.buffer);
		webGL2RenderingContext.bindVertexArray(null);
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, null);
		entry = { vertexArray: vertexArray, triangleIndexCount: indexEntry.triangleIndexCount, edgeIndexCount: indexEntry.edgeIndexCount, positionBuffer: positionBuffer };
		if (this.#terrainMeshTable.size >= TERRAIN_MESH_LIMIT) {
			const [oldestGeometry, oldestEntry] = this.#terrainMeshTable.entries().next().value;
			webGL2RenderingContext.deleteVertexArray(oldestEntry.vertexArray);
			webGL2RenderingContext.deleteBuffer(oldestEntry.positionBuffer);
			this.#terrainMeshTable.delete(oldestGeometry);
		}
		this.#terrainMeshTable.set(geometry, entry);
		return entry;
	}

	#readTerrainIndices(cellCount) {
		let entry = this.#terrainIndexTable.get(cellCount);
		if (entry === undefined) {
			const webGL2RenderingContext = this.#webGL2RenderingContext;
			const triangleList = [];
			const edgeList = [];
			for (let row = 0; row <= cellCount; ++row) {
				for (let column = 0; column <= cellCount; ++column) {
					const index = row * (cellCount + 1) + column;
					if (column < cellCount) {
						edgeList.push(index, index + 1);
					}
					if (row < cellCount) {
						edgeList.push(index, index + cellCount + 1);
					}
					if (column < cellCount && row < cellCount) {
						triangleList.push(index, index + cellCount + 1, index + cellCount + 2, index, index + cellCount + 2, index + 1);
					}
				}
			}
			const buffer = webGL2RenderingContext.createBuffer();
			webGL2RenderingContext.bindVertexArray(null);
			webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ELEMENT_ARRAY_BUFFER, buffer);
			webGL2RenderingContext.bufferData(webGL2RenderingContext.ELEMENT_ARRAY_BUFFER, System.Uint32Array.from(triangleList.concat(edgeList)), webGL2RenderingContext.STATIC_DRAW);
			webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ELEMENT_ARRAY_BUFFER, null);
			entry = { buffer: buffer, triangleIndexCount: triangleList.length, edgeIndexCount: edgeList.length };
			this.#terrainIndexTable.set(cellCount, entry);
		}
		return entry;
	}

	#clearMeshes() {
		for (const entry of this.#meshTable.values()) {
			this.#webGL2RenderingContext.deleteVertexArray(entry.vertexArray);
			entry.bufferList.forEach((buffer) => this.#webGL2RenderingContext.deleteBuffer(buffer));
		}
		this.#meshTable.clear();
	}

	//==============================================================================
	// 물체들을 한 색으로 그리기. (세모나 모서리 선)
	//==============================================================================
	/**
	 * @param { Array<object> } itemList - { mesh | model | terrain, matrix, color }.
	 * @param { Array<number> } viewProjection - 보기 투영 행렬.
	 * @param { boolean } isWireframe - 모서리 선으로 그릴지.
	 */
	#drawItems(itemList, viewProjection, isWireframe) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const viewProjectionElements = new System.Float32Array(viewProjection);
		const readLocation = this.#useProgram("flat", FLAT_VERTEXSHADER_SOURCE, FLAT_FRAGMENTSHADER_SOURCE);
		webGL2RenderingContext.uniformMatrix4fv(readLocation("viewProjectionMatrix"), false, viewProjectionElements);
		const matrixLocation = readLocation("modelMatrix");
		const colorLocation = readLocation("flatColor");
		for (const item of itemList) {
			if (item.mesh === undefined && item.terrain === undefined) {
				continue;
			}
			const entry = item.mesh !== undefined ? this.#readMesh(item.mesh) : this.#readTerrainMesh(item.terrain);
			webGL2RenderingContext.uniformMatrix4fv(matrixLocation, false, item.matrix);
			webGL2RenderingContext.uniform4fv(colorLocation, item.color);
			webGL2RenderingContext.bindVertexArray(entry.vertexArray);
			if (isWireframe) {
				webGL2RenderingContext.drawElements(webGL2RenderingContext.LINES, entry.edgeIndexCount, webGL2RenderingContext.UNSIGNED_INT, entry.triangleIndexCount * 4);
			}
			else {
				webGL2RenderingContext.drawElements(webGL2RenderingContext.TRIANGLES, entry.triangleIndexCount, webGL2RenderingContext.UNSIGNED_INT, 0);
			}
		}
		webGL2RenderingContext.bindVertexArray(null);
		for (const item of itemList) {
			if (item.model === undefined) {
				continue;
			}
			if (this.#modelRenderer === null) {
				this.#modelRenderer = new SkinnedModelRenderer(webGL2RenderingContext);
			}
			const matrixElements = new System.Float32Array(item.matrix);
			if (isWireframe) {
				this.#modelRenderer.drawWireframe(item.model, viewProjectionElements, matrixElements, item.color[0], item.color[1], item.color[2], item.color[3]);
			}
			else {
				this.#drawModelFaces(item.model, viewProjectionElements, matrixElements, item.color);
			}
		}
	}

	//==============================================================================
	// 모델을 한 색의 면으로. (엔진의 뼈대 선 셰이더로 세모를 그린다, 자세와 모프까지 같다)
	//==============================================================================
	#drawModelFaces(model, viewProjectionElements, matrixElements, color) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const shaderProgram = this.#modelRenderer.getWireframeShaderProgram();
		shaderProgram.useProgram();
		webGL2RenderingContext.uniformMatrix4fv(shaderProgram.getUniformLocation("viewProjectionMatrix"), false, viewProjectionElements);
		webGL2RenderingContext.uniformMatrix4fv(shaderProgram.getUniformLocation("modelMatrix"), false, matrixElements);
		webGL2RenderingContext.uniform4fv(shaderProgram.getUniformLocation("wireframeColor"), color);
		const skinList = model.getSkinList();
		for (const drawable of model.getDrawableList()) {
			this.#modelRenderer.uploadJointMatrices(skinList[drawable.skinIndex].jointMatrixArray);
			this.#modelRenderer.applyMorphUniforms(shaderProgram, drawable);
			webGL2RenderingContext.bindVertexArray(drawable.vertexArray);
			if (drawable.isIndexed) {
				webGL2RenderingContext.drawElements(webGL2RenderingContext.TRIANGLES, drawable.indexCount, drawable.indexComponentType, drawable.indexByteOffset);
			}
			else {
				webGL2RenderingContext.drawArrays(webGL2RenderingContext.TRIANGLES, 0, drawable.vertexCount);
			}
		}
		webGL2RenderingContext.bindVertexArray(null);
	}

	//==============================================================================
	// 뼈대 선으로 화면 채우기. (그린 화면을 지우고 선만)
	//==============================================================================
	drawWireframe(itemList, viewProjection, width, height) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, null);
		webGL2RenderingContext.viewport(0, 0, width, height);
		webGL2RenderingContext.disable(webGL2RenderingContext.SCISSOR_TEST);
		webGL2RenderingContext.clearColor(0.13, 0.135, 0.145, 1);
		webGL2RenderingContext.depthMask(true);
		webGL2RenderingContext.clear(webGL2RenderingContext.COLOR_BUFFER_BIT | webGL2RenderingContext.DEPTH_BUFFER_BIT);
		webGL2RenderingContext.disable(webGL2RenderingContext.DEPTH_TEST);
		this.#enableBlend();
		this.#drawItems(itemList, viewProjection, true);
		webGL2RenderingContext.disable(webGL2RenderingContext.BLEND);
	}

	//==============================================================================
	// 고른 물체의 테두리. (화면에 바로, 다른 물체에 가려도 보인다)
	//==============================================================================
	/**
	 * @param { Array<object> } itemList - { mesh | model | terrain, matrix, isChild }.
	 * @param { Array<number> } viewProjection - 보기 투영 행렬.
	 * @param { number } width - 화면의 너비. (화소)
	 * @param { number } height - 화면의 높이. (화소)
	 * @param { number } edgeWidth - 테두리의 굵기. (화소)
	 */
	drawSelection(itemList, viewProjection, width, height, edgeWidth) {
		if (itemList.length === 0) {
			return;
		}
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const target = this.#readMaskTarget(width, height);
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, target.framebuffer);
		webGL2RenderingContext.viewport(0, 0, width, height);
		webGL2RenderingContext.disable(webGL2RenderingContext.SCISSOR_TEST);
		webGL2RenderingContext.disable(webGL2RenderingContext.DEPTH_TEST);
		webGL2RenderingContext.disable(webGL2RenderingContext.CULL_FACE);
		webGL2RenderingContext.clearColor(0, 0, 0, 0);
		webGL2RenderingContext.clear(webGL2RenderingContext.COLOR_BUFFER_BIT);
		webGL2RenderingContext.enable(webGL2RenderingContext.BLEND);
		webGL2RenderingContext.blendEquation(webGL2RenderingContext.FUNC_ADD);
		webGL2RenderingContext.blendFunc(webGL2RenderingContext.ONE, webGL2RenderingContext.ONE);
		this.#drawItems(itemList.map((item) => ({ ...item, color: item.isChild ? CHILD_COLOR : SELECTED_COLOR })), viewProjection, false);
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, null);
		const readLocation = this.#useProgram("edge", EDGE_VERTEXSHADER_SOURCE, EDGE_FRAGMENTSHADER_SOURCE);
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, target.texture);
		webGL2RenderingContext.uniform1i(readLocation("maskTexture"), 0);
		webGL2RenderingContext.uniform1f(readLocation("edgeWidth"), edgeWidth);
		this.#enableBlend();
		webGL2RenderingContext.bindVertexArray(this.#emptyVertexArray);
		webGL2RenderingContext.drawArrays(webGL2RenderingContext.TRIANGLES, 0, 3);
		webGL2RenderingContext.bindVertexArray(null);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, null);
		webGL2RenderingContext.disable(webGL2RenderingContext.BLEND);
	}

	#readMaskTarget(width, height) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		if (this.#maskTarget !== null && this.#maskTarget.width === width && this.#maskTarget.height === height) {
			return this.#maskTarget;
		}
		if (this.#maskTarget !== null) {
			webGL2RenderingContext.deleteFramebuffer(this.#maskTarget.framebuffer);
			webGL2RenderingContext.deleteTexture(this.#maskTarget.texture);
		}
		const texture = webGL2RenderingContext.createTexture();
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, texture);
		webGL2RenderingContext.texStorage2D(webGL2RenderingContext.TEXTURE_2D, 1, webGL2RenderingContext.RGBA8, width, height);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MIN_FILTER, webGL2RenderingContext.NEAREST);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MAG_FILTER, webGL2RenderingContext.NEAREST);
		const framebuffer = webGL2RenderingContext.createFramebuffer();
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, framebuffer);
		webGL2RenderingContext.framebufferTexture2D(webGL2RenderingContext.FRAMEBUFFER, webGL2RenderingContext.COLOR_ATTACHMENT0, webGL2RenderingContext.TEXTURE_2D, texture, 0);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, null);
		this.#maskTarget = { framebuffer: framebuffer, texture: texture, width: width, height: height };
		return this.#maskTarget;
	}
}


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 세모 번호에서 겹치지 않는 모서리의 번호.
//==============================================================================
function readEdgeIndices(indices) {
	const edgeSet = new System.Set();
	const edgeList = [];
	for (let index = 0; index + 2 < indices.length; index += 3) {
		for (let side = 0; side < 3; ++side) {
			const first = indices[index + side];
			const second = indices[index + (side + 1) % 3];
			const key = System.Math.min(first, second) * 16777216 + System.Math.max(first, second);
			if (!edgeSet.has(key)) {
				edgeSet.add(key);
				edgeList.push(first, second);
			}
		}
	}
	return edgeList;
}
