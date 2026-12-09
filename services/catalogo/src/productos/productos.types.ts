// Formas del contrato contracts/api/catalogo.openapi.yaml (snake_case, como viajan por HTTP).

export interface ProductoDto {
  id: string;
  comercio_id: string;
  nombre: string;
  descripcion: string | null;
  precio_centavos: number;
  moneda: string;
  stock: number;
  disponible: boolean;
  /** (v0.4.0) La foto, o null si no tiene. */
  foto: { url: string; miniatura_url: string } | null;
  creado_en: string;
  actualizado_en: string;
}

export interface MenuDto {
  comercio_id: string;
  productos: ProductoDto[];
}

export interface CrearProductoDto {
  nombre: string;
  descripcion?: string;
  precio_centavos: number;
  moneda: string;
  stock: number;
}

export type ActualizarProductoDto = Partial<Omit<CrearProductoDto, 'descripcion'>> & { descripcion?: string | null };

/** (v0.3.0) Un resultado de la búsqueda: el producto y cuánto se parece a lo buscado (0 a 1). */
export interface ProductoEncontradoDto extends ProductoDto {
  relevancia: number;
}

export interface ResultadoBusquedaDto {
  q: string;
  productos: ProductoEncontradoDto[];
}
