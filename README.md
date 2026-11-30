# Control de almacenes — facturación, inventario y rentabilidad

Sistema web para varios almacenes. Cada almacén tiene su propio sitio de facturación
(vender, cotizar, inventario, caja) y la administración ve el consolidado con la ganancia real.

## Quién ve qué

| | Personal del almacén | Jefa | Administrador |
|---|---|---|---|
| Facturar y cotizar | Sí (solo su almacén) | No | No |
| Inventario y precios de venta | Sí (su almacén) | Consulta | Consulta |
| **Precio de costo y ganancia** | **No lo ve nunca** | Sí | Sí |
| Reportes de todos los almacenes | No | Sí | Sí |
| **Cajas de todos los almacenes (qué entregan)** | **Solo la suya** | Sí | Sí |
| Contar los billetes y monedas del cajón | Sí (el suyo) | Ve el resultado | Ve el resultado |
| Trasladar mercancía a otro almacén | Sí (desde el suyo) | Sí (desde cualquiera) | Sí (desde cualquiera) |
| Manejar la bodega enlazada a su almacén | Sí (entradas y despachos) | Sí | Sí |
| **Cuánto vale la mercancía de la bodega** | **No lo ve** | Sí | Sí |
| Crear/borrar almacenes, sedes y usuarios | No | Sí | Sí |

La idea de fondo: **el vendedor factura al precio que quiera**; el costo lo pone la
administración y la ganancia se calcula solo para ellos.

## El sitio de cada almacén

- **Facturar**: busca productos (escribe `3*lamina` para 3 unidades), precio editable línea
  por línea, descuento, IVA 19% opcional, varias formas de pago con cálculo de cambio, y
  vista previa de cómo saldrá impresa. Al cobrar, descuenta el inventario.
- **Rápidos**: botones de facturación rápida, propios de cada sede (ver abajo).
- **Cotizar**: calculadora de metros cuadrados para techos PVC (lámina, cornisa, omega,
  vigueta, ángulo y tornillos, con las mismas fórmulas del programa original) más productos
  sueltos. Las cotizaciones no mueven inventario.
- **Facturas**: historial por día con **filtro por forma de pago** y **búsqueda por número o
  cliente en todas las fechas**, reimprimir, **editar**, cambiar la forma de pago, anular (al
  anular, el inventario se devuelve) y **pasar una cotización a factura**.
- **Productos**: catálogo con precio de venta, unidad y existencias; buscador, edición en la
  misma fila, entradas de mercancía y carga del inventario desde Excel (se descarga como está
  hoy, se llena y se sube). Nada de esto recarga la pantalla.
- **Traslados**: hoja para mandar mercancía a otro almacén, sin precios. Sale del inventario de
  aquí y entra al de allá.
- **Movimiento**: qué material salió hoy —vendido, trasladado— y qué entró, imprimible.
- **Caja**: cuadre del día por forma de pago, gastos del día, «efectivo a entregar»
  (efectivo cobrado menos gastos) y el **conteo de billetes y monedas**, con cierre imprimible.
- **Mis datos**: encabezado, dirección, NIT, teléfono, nota al pie y formas de pago que salen
  impresos.

## El catálogo de productos

La pantalla «Productos» (y la de la bodega, que es la misma) trabaja sin recargar la página:

- **Buscador**: filtra mientras escribes, sin tildes y por palabras — «tub 1/2» encuentra
  «Tubo PVC 1/2». `Esc` limpia la búsqueda.
- **Editar en la misma fila**: el nombre, la unidad, el precio de venta y si descuenta
  inventario se cambian ahí mismo. `Enter` guarda, `Esc` cancela. Las existencias no se tocan
  al editar: para eso está «Entró». Si el nombre nuevo ya lo tiene otro producto, avisa en vez
  de romperse.
- **Entró**: se anota la cantidad y la fila se actualiza sola, dejando el movimiento registrado.
- **Quitar** y **Devolver**: ver abajo.
- Todo lo que pasa se avisa en una línea arriba de la tabla, y la fila que cambió se resalta
  un segundo.

Si el navegador no tiene JavaScript, la pantalla sigue funcionando con los formularios de
siempre (recargando, como antes).

### «Quitar» no borra: desactiva

Cuando quitas un producto, el sistema hace `activo = false`. El producto desaparece del
catálogo y de la búsqueda al facturar, pero **nada de lo ya hecho se mueve**: cada línea de
factura guarda su propia copia de la descripción, la cantidad, el precio, el costo y el total
(tabla `documento_items`), así que los totales, la caja y los reportes quedan exactos. Marcando
«Ver los quitados» aparecen tachados y con el botón **Devolver** vuelven al catálogo con su
mismo historial.

Ni siquiera un borrado real en la base de datos cambiaría una factura: la referencia al
producto es `ON DELETE SET NULL`, así que la línea se quedaría con su descripción y su total,
solo sin el enlace al producto. Aun así el sistema nunca borra productos: solo los desactiva.

## Vender una unidad con defecto

Cuando una unidad tiene un defecto (rayada, golpeada, sin empaque) y hay que venderla más
barata, **no se crea un producto nuevo**: en Facturar se agrega el producto de siempre y en su
línea se toca **«defecto»**. El sistema pide el motivo y, si la línea tiene varias unidades,
cuántas tienen el defecto; esas quedan en una línea aparte, marcada «Con defecto: rayada», y el
cursor salta al precio para ponerle el valor rebajado. Tocar la marca la quita.

Así la unidad sale **del inventario correcto** y con **su costo real**, la ganancia de la factura
es la verdadera (aunque sea pérdida), y en la factura impresa se lee el motivo. Nunca hubo un
bloqueo para vender por debajo del costo: el precio de cada línea siempre se ha podido cambiar;
lo que faltaba era una forma ordenada de registrar el porqué.

En el **Reporte mensual** hay una sección **«Ventas con defecto»**: qué se vendió, el motivo, el
precio normal, a cuánto se vendió, el costo y la pérdida, con totales del mes.

Si alguien intenta crear un producto con «defecto», «dañado», «rayado», «saldo»… en el nombre,
el catálogo le recuerda que no hace falta y le explica cómo hacerlo desde la caja.

## Inventario (usuario sin dinero)

El rol **inventario** maneja la mercancía y no ve nada de plata: ni precios, ni costos, ni
ventas en pesos, ni caja. Si intenta abrir una pantalla de caja, facturas o reportes, el sistema
le responde 403. El usuario `inventario` se crea solo en el primer despliegue (la clave sale una
vez en el registro del despliegue). El administrador puede crear más en «Almacenes y usuarios»,
con acceso a **todos los almacenes** o **solo a uno**. La jefa y el administrador también entran,
desde la pestaña «Inventario».

- **Existencias**: lo que hay hoy en cada almacén o en todos, con búsqueda, filtros (en cero,
  en negativo) y el último movimiento de cada producto. Descargable en Excel.
- **Movimientos**: entre dos fechas cualquiera, por almacén y producto. En **resumen por
  producto**: cuánto había al empezar, entradas, traslados recibidos, vendido, traslados
  enviados, salidas, ajustes y cuánto quedó; cada fila cuadra sola. O **movimiento por
  movimiento**, con quién lo hizo. En Excel, las dos hojas.
- **Kardex de un producto**: cada movimiento con su referencia (factura, traslado, entrada,
  salida o conteo), quién lo hizo y el saldo después de cada uno. Sirve para cualquier rango
  de fechas y dice cuánto había en una fecha pasada.
- **Entrada**: mercancía que llega y no es traslado (compra a proveedor, devolución de cliente,
  sobrante…), con motivo y nota, varias líneas a la vez.
- **Salida**: mercancía que sale y no es venta ni traslado (dañado, consumo interno, pérdida o
  robo, devolución a proveedor, muestra, vencido…). No deja sacar más de lo que dice el sistema;
  si el sistema está mal, primero se hace un conteo.
- **Conteo físico**: se escribe lo contado (una estantería hoy, otra mañana); la diferencia se
  ve mientras se escribe y, al guardar, el sistema queda con lo contado y la diferencia en el
  kardex.
- **Traslados**: la misma hoja de traslado de siempre, sin precios.
- **Documentos**: cada entrada, salida y conteo queda numerado por almacén, imprimible con
  firmas, y se puede **anular** (el inventario vuelve exactamente a como estaba, con su propio
  movimiento).

Para que el kardex sea completo, ahora **todo** cambio de existencias deja su movimiento: las
ventas, las facturas anuladas y también las **corregidas** (antes la corrección movía el
inventario sin dejar huella), las cargas de Excel, las existencias iniciales al crear un
producto, los traslados, las entradas, las salidas y los conteos. Lo anterior a esta versión se
reconstruye desde las existencias de hoy hacia atrás.

## Un producto, una sola vez en cada almacén

Cada almacén tiene **su propio catálogo**: el mismo producto en dos sedes son dos registros, uno
por sede, cada uno con su precio, su costo y sus existencias. Eso es lo correcto y no es un
repetido. Lo que no puede pasar es que **dentro de una misma sede** el producto aparezca dos veces.

Un producto se reconoce por su nombre **sin mayúsculas, sin tildes y sin espacios de sobra**:
«Tubo 1/2», «TUBO 1/2» y «tubo  1/2 » son el mismo. Así lo reconocen todos los caminos que crean
productos:

- **Catálogo y bodega**: si escriben un nombre que ya existe (escrito como sea), se actualiza ese
  y se avisa «Ya existía…»; no se crea otro. Tampoco se puede renombrar un producto con el nombre
  de otro, ni devolver un quitado si ya hay uno activo con ese nombre.
- **Excel**: la revisión y el guardado usan la misma regla (antes la revisión decía «se
  actualiza» y al guardar se creaba otro cuando el nombre venía en mayúsculas).
- **Traslados**: si la sede que recibe ya tiene el producto escrito distinto, se le suma a ese
  (antes se creaba otro en la sede que recibe).

Por dentro, cada producto tiene una columna `nombre_clave` con esa forma normalizada, y la base
de datos tiene un **candado** (índice único por almacén sobre los productos activos). El candado
se pone solo en cuanto no quedan repetidos: en el primer despliegue si ya no hay, o al terminar de
juntarlos en «Productos repetidos».

Todos los buscadores y listas de la sede —Facturar, Cotizar, Productos, Bodega, Rápidos y
Traslados— muestran solo productos de su almacén, y el servidor rechaza tocar un producto de
otra sede aunque alguien lo intente a mano.

## Productos repetidos

En **Reparar → Productos repetidos** (admin y jefa) hay un resumen de **todas las sedes** con
cuántos repetidos tiene cada una, y por almacén dos tipos de grupos:

- **El mismo nombre escrito distinto** («Tubo 1/2» y «TUBO 1/2»). Al juntarlos, las ventas pasan
  al que se queda y **las existencias se suman**; en la revisión se puede escribir el número
  contado si es otro. Se propone quedarse con el que tiene costo, más ventas y más existencias.
- **Los creados para vender con defecto** («TUBO 1/2 DEFECTO»): productos **sin costo** cuyo
  nombre contiene el de uno **con costo** del mismo almacén.

También se pueden juntar a mano, escogiendo cuál se queda y cuáles son repetidos.

Antes de aplicar se muestra exactamente lo que va a pasar (se hace y se deshace, como en
Reparar). Al confirmar, por cada repetido:

- Sus ventas pasan al producto bueno. **Las facturas no cambian para el cliente**: conservan
  descripción, cantidad, precio y total.
- Opcional, marcado por defecto: esas ventas toman el **costo del producto bueno**, y la ganancia
  de esas facturas se recalcula (antes salía inflada porque el repetido no tenía costo).
- Opcional: quedan marcadas «con defecto», y salen en el reporte.
- Opcional: las unidades que se vendieron como repetido se **descuentan del producto bueno**,
  porque salieron físicamente de ese inventario y nunca se le descontaron.
- Botones rápidos, traslados y cotizaciones que usaban el repetido pasan al producto bueno.
- El repetido se **desactiva** (no se borra) y queda registrado en «Ya unificados».

Solo se pueden juntar productos del mismo almacén.

## De cotización a factura

Cuando el cliente que cotizó vuelve y dice «sí, lo llevo», la cotización no se vuelve a
digitar: en «Facturas» → tipo *Cotizaciones*, cada una tiene el botón **«Pasar a factura»**
(también está en la pantalla de imprimir la cotización). Para encontrar una cotización de
otro día, el buscador acepta el **número** o el **nombre del cliente** y busca en todas las
fechas.

El botón abre la pantalla de venta con una **factura nueva, con su propio número**, ya cargada
con los productos, cantidades, detalles, cliente, descuento e IVA de la cotización. Se cobra al
**precio cotizado**, que fue lo que se le prometió al cliente; si algún producto cambió de precio
en el catálogo desde entonces, una franja azul lo avisa («cotizado $ 28.000, hoy $ 32.000»), y
antes de cobrar se puede cambiar cualquier cantidad o precio. Si había otra venta a medias en
pantalla, queda **en espera**: no se pierde nada.

Al cobrar, la factura descuenta inventario como cualquier venta, toma el costo del momento para
la ganancia y queda **enlazada a su cotización**. La cotización no se modifica, pero en el
historial dice **«Facturada en N° X»**, y la factura dice **«de la cotización N° Y»**. Si alguien
intenta cobrar de nuevo una cotización ya facturada, el sistema lo pregunta y la franja lo advierte
en rojo (puede ser otra venta legítima). Si la factura se anula, la cotización vuelve a quedar
pendiente. El botón **«Soltar la cotización»** cobra lo cargado como una venta normal, sin enlace.

Cada sede solo puede pasar a factura **sus propias** cotizaciones: el enlace se verifica en el
servidor contra el almacén de quien cobra.

## Facturación rápida (botones)

Para lo que se vende todo el día sin tener que buscarlo: en **«Rápidos»** cada almacén arma sus
botones y en la pantalla de venta aparecen encima del buscador. Un clic —o `Alt+1` … `Alt+9` para
los primeros nueve— carga de una vez lo que el botón trae, con su cantidad, y abajo dice qué
agregó.

Un botón puede traer **un solo producto** («1 × Tubo PVC 1/2») o **un combo** («3 × Lámina,
2 × Omega, 1 × Tornillos»): se arma buscando los productos y poniéndole la cantidad a cada uno.
Además tiene nombre corto, color para distinguirlo de lejos, y se puede **editar, apagar sin
borrarlo, reordenar** (los atajos siguen el orden) **y borrar**. Borrar un botón no toca los
productos ni las ventas.

**Cada sede es independiente**: los botones se guardan con el almacén, se arman solo con los
productos de ese almacén y usan su precio. Dos sedes pueden tener un botón con el mismo nombre y
cada una carga lo suyo; ninguna ve ni puede tocar los botones de la otra.

Si a un botón le quitan del catálogo alguno de sus productos, deja de aparecer al facturar —para
que nadie cobre algo que ya no existe— y en «Rápidos» queda marcado como **«revisar»**.

## Filtrar las facturas por forma de pago

En «Facturas» hay un filtro al lado de la fecha: **Todas**, **Efectivo**, **Transferencia**,
**Solo las mixtas** y **Sin forma de pago**.

Una factura mixta —parte en efectivo, parte en transferencia— **sale en los dos filtros**, con su
total completo y sin partirse; en la tabla va marcada con la etiqueta «mixta». Para que ese total
no confunda, al filtrar aparece una tarjeta aparte, *«Entró en efectivo ese día»* (o en
transferencia), que sí reparte las mixtas y dice cuánto dinero entró de verdad por esa vía. Es el
mismo número del cuadre de caja.

«Sin forma de pago» sirve para cazar las facturas a las que todavía no se les anotó cómo se
pagaron, y el filtro se conserva al anotarlas desde ahí mismo. En cotizaciones el filtro no
aparece, porque no tienen pago.

## Contar el dinero de la caja (arqueo)

En «Caja», debajo del cuadre, está **«Contar el dinero de la caja»**: se anota cuántos billetes
y cuántas monedas hay de cada denominación colombiana (100.000, 50.000, 20.000, 10.000, 5.000 y
2.000 en billetes; 1.000, 500, 200, 100 y 50 en monedas) y el sistema va sumando mientras se
escribe, sin recargar nada. `Enter` salta a la siguiente casilla, como una calculadora.

Al lado aparece la cuenta:

```
  Base con la que abrió la caja      (el fondo para dar vueltas)
+ Efectivo cobrado por esta caja
− Gastos pagados de esta caja
= Debería haber
  Contado                            (lo que acabas de contar)
= Diferencia                         (verde si cuadra, rojo si falta, ámbar si sobra)
```

La transferencia no entra: ese dinero ya está en el banco, no en el cajón. Si el almacén tiene
más de una caja, cada cajero cuenta **su propio cajón** y la pantalla se lo recuerda, diciéndole
además cuánto debe entregar el almacén completo.

El conteo se guarda por almacén, día y caja —volver a guardar reemplaza el anterior, y hay botón
para borrarlo—, sale impreso en el cierre de caja (con la letra encogida si hace falta, para que
nunca se vaya a una segunda hoja) y la administración lo ve en su pantalla «Cajas», en las
columnas **Contado** y **Diferencia**.

## Ventas por producto, con cualquier rango de fechas

El Reporte mensual cuenta por mes. Para un día, una semana o cualquier otro periodo está la
pestaña **«Por producto»** (admin y jefa): se escoge **desde** y **hasta**, o un atajo (Hoy,
Ayer, Esta semana, Semana pasada, Últimos 7 días, Este mes, Mes pasado, Últimos 30 días), la
región o el almacén, y opcionalmente se busca un producto por nombre.

- **Global:** cada producto vendido en ese rango con sus unidades, lo vendido, el costo, la
  ganancia, en cuántas facturas y cuándo fue la última venta. Se ordena tocando el título de la
  columna y se descarga en Excel.
- **Individual:** tocando un producto se ve su historia en esas fechas: **cuándo se vendió**
  (por día, semana o mes, incluidos los días en que no se vendió nada), **por sede**,
  **factura por factura** (con cliente, quién vendió, precio y si fue con defecto), los
  movimientos de inventario (entradas, traslados, ajustes) y cuánto hay hoy en cada sede.
  También se descarga en Excel.

«Vendido» reparte el descuento y el IVA de cada factura entre sus productos, así que la suma
coincide con el Reporte mensual y con las Cajas. Las facturas anuladas no cuentan y un mismo
producto en varias sedes suma junto. Desde «Hoy» y desde el Reporte mensual, cada material es
un enlace directo a su historia de ese día o de ese mes.

## Cajas de todos los almacenes (administración)

La pestaña **«Cajas»** solo aparece para quien administra (jefa y administrador); el personal
del almacén no entra ahí —si escribe la dirección a mano, el sistema le responde 403—. Muestra,
de todos los almacenes al tiempo:

| | |
|---|---|
| **Venta total** | lo facturado, sin contar facturas anuladas |
| **Transferencia** | lo que entró al banco |
| **Efectivo** | lo que entró en billetes |
| **Otros pagos** | solo aparece si algún almacén cobró con una forma de pago distinta (datáfono, etc.) |
| **Gastos** | lo que se pagó de esa caja |
| **Efectivo a entregar** | efectivo − gastos, igual que en el cierre del almacén |

Debajo de cada almacén va **caja por caja** (cada usuario que factura es una caja), así se ve
quién vendió cuánto y cuánto debe entregar cada uno; las cajas que no facturaron aparecen en
cero. Un gasto anotado desde administración sale marcado como tal, para que el cuadre siga
sumando. Se puede ver un día o un rango de fechas, y descargar todo en Excel.

Los números son exactamente los mismos que ve cada almacén en su pantalla «Caja»: la cuenta se
hace una sola vez, así que no hay dos verdades.

## Varias facturas abiertas a la vez

Dos clientes al tiempo: uno no se decide y el otro sí. Con **«+ Nueva factura»** lo que está en
pantalla pasa solo a espera —sin preguntar nada— y queda una hoja en blanco para atender al
siguiente. Arriba quedan las dos como pestañas: la negra es la que está abierta y las grises las
que esperan; se salta de una a otra con un clic. La tecla **F2** hace lo mismo que el botón.
En «Cotizar» funciona igual, con su propia lista.

Cada pestaña se nombra sola: con el nombre del cliente si ya lo escribieron, y si no con la hora
(«Venta 10:16 a. m.»), y muestra el total en vivo.

Tres detalles que importan en el mostrador:

- Si hay una factura abierta y se retoma otra, la abierta se guarda sola: no hay forma de perder
  trabajo. El botón **«Vaciar»**, abajo, es el único que descarta, y pide confirmación.
- Si se recarga la página, se cierra el navegador sin querer o se va la luz, al volver a entrar la
  factura que estaba en pantalla se recupera sola (se va guardando en el mismo equipo). Las que
  están en espera viven en el servidor, así que también se pueden retomar desde otra caja del mismo
  almacén o desde otro dispositivo.
- Una factura en espera **no es una factura todavía**: no tiene número, no descuenta inventario y no
  aparece en caja ni en los reportes. La mercancía sigue disponible para quien la compre primero;
  el inventario solo se mueve al cobrar.

Cada almacén puede tener hasta 30 en espera de cada tipo, y las que pasan de un mes se borran solas.

## Corregir una factura o una cotización

Una venta mal hecha se corrige en vez de anularla y volverla a hacer. En «Facturas», el botón
**Editar** la abre en la pantalla de venta tal como quedó —productos, cliente, descuento, IVA y
pagos— y al guardar **conserva su número y su fecha**. Igual con las cotizaciones.

Por dentro es como deshacerla y rehacerla, todo en una sola transacción: se devuelve al inventario
lo que la factura había descontado, se descuenta lo nuevo y se vuelven a calcular totales, costo y
ganancia con los precios de costo de hoy. Si una factura de 3 láminas se corrige a 5, el inventario
queda con 5 descontadas, no con 8.

La **forma de pago** se cambia sin abrir nada: en la misma lista, cada factura del día trae un
selector y un valor —y un segundo par para los pagos mixtos—. No deja guardar si los pagos suman
menos que el total.

Quién y hasta cuándo: el personal del almacén corrige **las facturas del día**, que es cuando
aparecen los errores, y las de días anteriores quedan congeladas para que un reporte ya revisado no
cambie por detrás. Las cotizaciones se pueden corregir siempre, porque no mueven inventario ni caja.
Cada corrección queda registrada con el usuario y la hora, y la lista muestra cuántas veces se editó
cada documento.

## Bodega

Una **bodega** es un almacén que **nunca vende**: solo guarda mercancía y la despacha. Se crea en
«Almacenes y usuarios» eligiendo de qué almacén es —por ejemplo, bodega de PVElectricos—, y a partir
de ahí el usuario de ese almacén ve una pestaña **«Bodega»** en su propia sesión, sin usuario ni
clave aparte. Desde ahí registra lo que entra (a mano o con el Excel de siempre) y despacha a
cualquier almacén con la misma hoja de traslado, que es la que ya conoce: sin precios, con su
consecutivo y sus firmas.

La bodega no tiene Facturar, ni Cotizar, ni Caja, y tampoco aparece en el panel de ventas ni en el
reporte mensual, porque no vende nada.

### Cuánto vale la bodega

En la pestaña **«Bodega»** del panel de administración (solo admin/jefa, porque son costos):
producto por producto, las existencias, el precio de costo, el valor a costo —existencias × costo—
y el mismo valor con un **porcentaje encima que tú defines**. Abajo, el total de la bodega en las
dos cifras, y el botón para bajarlo en Excel.

El porcentaje se cambia en el momento para mirar cuánto daría con otro número, y se puede dejar fijo
por bodega. Es **solo para valorar**: la mercancía sigue saliendo hacia los almacenes a su costo
real, para que la ganancia de cada almacén no se vea afectada por un sobrecosto interno.

El valor se mueve solo: sube cuando entra mercancía y baja cuando se despacha. Si algún producto con
existencias no tiene precio de costo, la pantalla avisa, porque ese entra al total como si valiera
cero.

## Traslados entre almacenes

Mandar mercancía a otro almacén **no es una venta**: no lleva precio, no entra a la caja y no
cambia la ganancia de nadie. (Facturar a cero pesos sería peor: el que envía se comería el costo
como pérdida y el que recibe quedaría con ganancia inflada.)

En «Traslados» se arma la hoja con los productos del propio catálogo y las cantidades, se elige el
almacén que recibe y quién lleva la mercancía, y se imprime con espacio para las dos firmas. Al
guardar, la mercancía sale del inventario de origen y entra al de destino en el mismo momento. Si
el producto no existe en el almacén que recibe, se crea allá con su nombre, unidad y **precio de
costo**, para que la ganancia de ese almacén salga bien cuando lo venda; si ya existía, solo se le
suma la cantidad y no se le tocan sus precios.

Puede hacer una hoja el propio almacén que envía y también admin/jefa desde su panel, donde además
se ve el historial completo con filtros por almacén y fecha. Un traslado se puede anular y todo
vuelve a su sitio; si el almacén de destino ya vendió esa mercancía, el sistema no deja anular y
lo dice.

## Movimiento del día

Cada almacén tiene la pestaña «Movimiento»: cuánto material salió hoy, producto por producto.
Muestra lo vendido (cantidad, unidad y valor), lo que salió por traslado hacia otro almacén —marcado
aparte, porque no es venta— y lo que entró, sea por traslado recibido o por entrada de mercancía.
Se imprime en el papel del almacén y se puede bajar en Excel. Debajo queda el **registro de los
últimos 15 días** (facturas, unidades vendidas y valor por día, con un clic para ver el detalle de
cualquier día). Como la ve el personal, ahí no aparece el costo ni la ganancia.

## Impresión

La factura se arma **siempre dentro de 22 × 14 cm**: 3 cm para los datos del almacén y 11 cm para
los productos, la forma de pago y el total. Si hay muchos productos la letra se aprieta sola —de
12 px hasta 7,5 px— para que quepan hasta unas 26 líneas sin recortar nada.

**El sistema no le impone el tamaño de hoja a la impresora.** La página no declara ningún tamaño:
usa el que tenga configurado el driver —en la Ricoh, media carta de 8,5 × 6,5 pulgadas— y arma la
factura dentro de él. Esto es a propósito: las multifuncionales de oficina comparan el tamaño que
pide el trabajo contra el que tiene declarado la bandeja, y si no coinciden al milímetro rechazan
el trabajo o lo reportan como atasco. Dejando que mande el driver, no hay discusión posible.

Lo único que sí declara la página es la **orientación**: media carta va acostada (`size: landscape`,
el lado largo en horizontal) y la hoja carta parada. Eso no impone medidas —solo dice cuál lado va
horizontal— así que no hay conflicto con la bandeja, y evita que la impresora escriba a lo largo del
lado angosto de la hoja.

El bloque de la factura **no tiene alto fijo**: mide lo que mide su contenido, con un tope de
12,5 cm. Ese tope no es el alto de la hoja, es hasta dónde la dejamos crecer para que quepa con
holgura en el área que de verdad imprime la máquina (toda impresora tiene un borde que no puede
marcar). Cuando el bloque tenía alto fijo y el área imprimible resultaba más corta, no cabía y se
partía en dos hojas —los productos en una, empujados hacia abajo, y la firma en otra—. Si el
contenido pasa del tope, la letra se encoge hasta que quepa.

Cada almacén (y cada caja) se configura desde «Almacenes y usuarios»:

| Papel | Para qué |
|---|---|
| **Media carta (8,5 × 6,5 pulgadas)** | La impresora tiene media carta cargada (21,6 × 16,5 cm). |
| **Hoja carta (se corta)** | Se imprime en carta completa; la factura ocupa la parte de arriba y hay una línea punteada por dónde cortar. |
| **Ticket POS 80mm / 58mm** | Impresora térmica de tirilla, con el formato de siempre. |

La factura lleva arriba el negocio (nombre, dirección, teléfono y NIT) y al frente el tipo de
documento, el número, la fecha y la hora; después el cliente y **quién lo atendió**; la tabla de
productos con cantidad, valor unitario y valor total; los totales a la derecha y la forma de pago a
la izquierda; y al cerrar, la línea de firma y sello con un mensaje corto al frente. Sin cuadrícula.

La **forma de pago** sale sola: con un solo método dice «Efectivo» o «Transferencia»; con dos o más
dice **«Mixto»** y debajo el desglose de cada uno y el cambio. Los métodos de la lista los define
cada almacén en «Mis datos».

La vista previa de la pantalla de venta muestra la hoja tal como va a salir, con su tamaño real.

La factura se imprime **siempre en una sola hoja**: el bloque tiene un alto fijo menor que el área
útil del papel y, si el contenido no cupiera, un script encoge la letra hasta que quepa en vez de
saltar a otra hoja. Antes, un milímetro de sobra empujaba una segunda hoja casi en blanco y la
impresora la reportaba como atasco. Probado de 1 a 40 productos: una hoja, sin cortar nada.

En el PC de la caja: el tamaño de papel se configura **en la impresora** (el tamaño de la bandeja,
desde el panel del equipo) y **en el driver** (preferencias de impresión), no en el sistema. Después
de cambiar algo ahí hay que **cerrar y volver a abrir Chrome**, que lee los datos de la impresora
una sola vez y los deja en caché. En la ventana de impresión: escala 100 % —nunca «ajustar al área de impresión»—
y encabezados y pies de página apagados. Para imprimir sin ninguna ventana, un acceso directo a
Chrome con `--kiosk-printing` manda el trabajo derecho a la impresora predeterminada.

Hoy:

| Almacén | Sede | Impresión |
|---|---|---|
| PVC La 11 | Valledupar | Ticket POS 80mm |
| Techos PVC | Valledupar | Hoja carta / media carta |
| Universal Viviana | Valledupar | Hoja carta / media carta |
| PVElectricos | Valledupar | Hoja carta / media carta |

## Cajas (quién atendió)

Un almacén puede tener varias cajas. En «Almacenes y usuarios» → **«Agregar una caja»** se crea en
un paso: se elige el almacén, se le pone el nombre («Caja 1», «Caja 2», el nombre del vendedor…) y
una clave; el usuario para entrar se arma solo (por ejemplo `techospvc-caja2`). Ese nombre es el que
sale impreso como **«Lo atendió»** y se puede cambiar cuando se quiera desde la lista de usuarios.

Cada caja puede imprimir en **su propio papel**, independiente del almacén: por ejemplo la caja 1 en
hoja carta y la caja 2, que manda a una Ricoh MP C3003 cargada con media carta, en media carta. Si
se deja en «Papel del almacén», usa el del almacén.

## Varios usuarios en un mismo almacén

Un almacén puede tener los usuarios que necesite (por ejemplo dos cajas). Todos los usuarios
del mismo almacén comparten **el mismo inventario, el mismo catálogo y la misma numeración de
facturas**, y cada factura queda marcada con el usuario que la hizo. Los inventarios de
almacenes distintos están completamente separados: uno no ve ni afecta los productos del otro.

El cierre de caja es **por almacén y por día**: si hay dos cajas, el cierre suma lo de ambas.

## Sedes / regiones

Un almacén pertenece a una sede (por ejemplo Valledupar). Desde «Almacenes y usuarios» se
crean sedes nuevas, se crean almacenes asignándoles sede e impresión, y se borran almacenes
(escribiendo su nombre exacto como confirmación, porque se borra con todas sus facturas,
productos y gastos). Los reportes de la jefa agrupan por sede.

## Cómo se calcula la ganancia

En «Costos» la administración elige un almacén y define el precio de costo de cada producto.
Al guardar una factura, el sistema toma ese costo y lo guarda como una foto dentro de la
factura, así que cambiar el costo después no altera las facturas viejas.

Se muestran dos cifras, ambas solo para admin/jefa:

    ganancia bruta = (lo cobrado sin IVA y ya con el descuento) − (costo de la mercancía vendida)
    ganancia neta  = ganancia bruta − gastos del período

La **bruta** dice si se está vendiendo con buen margen; la **neta** es lo que realmente queda.

## Reparar (precios invertidos y ganancia vieja)

Como el costo queda congelado dentro de cada factura, cambiar el catálogo hoy no arregla lo ya
vendido. La pestaña «Reparar» (admin/jefa) sí toca las facturas y resuelve los dos casos que se
presentan en la práctica:

1. **Precios invertidos**: lista los productos cuyo costo quedó por encima del precio de venta
   —la señal de que el Excel traía las dos columnas cambiadas—, intercambia los dos valores en los
   que se marquen y vuelve a calcular las facturas donde se vendieron.
2. **Ganancia de facturas hechas antes de poner el costo**: vuelve a tomar el precio de costo que
   hay hoy en «Costos» y recalcula, con filtro opcional de almacén y de fecha «desde».

Lo que se cobró no se toca nunca: el total de cada factura sigue siendo el que pagó el cliente.
Solo cambian el costo y la ganancia, que son cifras internas.

La vista previa no es una estimación: el cambio se ejecuta de verdad dentro de una transacción, se
mide el resultado y se deshace con `ROLLBACK`. Lo que muestra la pantalla es exactamente lo que
queda al confirmar.

Para que no vuelva a pasar, al revisar un Excel el sistema avisa si el costo viene por encima de la
venta y ofrece una casilla para enderezar las dos columnas antes de guardar.

## Subir inventario desde Excel

Hay dos puertas al mismo mecanismo:

- **El almacén**, desde «Productos»: descarga su inventario tal como está hoy (nombre, unidad,
  precio de venta, existencias), lo llena en Excel y lo sube. Su archivo **no trae el precio de
  costo**, y si alguien le agrega esa columna a mano, se ignora: el costo no se puede ver ni
  cambiar desde el almacén.
- **Admin/jefa**, desde «Subir Excel»: lo mismo para cualquier almacén y **con costos**, más la
  plantilla de ejemplo.

En «Subir Excel» (admin/jefa) se cargan muchos productos de una vez a cualquier almacén.
Acepta .xlsx, .xls y .csv, con los encabezados en la primera fila. Solo `nombre` es
obligatorio; reconoce también nombres parecidos («producto», «costo», «cantidad», «stock»)
y entiende precios escritos como `27.000` o `$ 27.000`. Antes de guardar muestra una vista
previa con qué se crea y qué se actualiza, y permite elegir si las existencias del archivo
**reemplazan** o se **suman** a las actuales. Hay una plantilla de ejemplo descargable.

## Claves de usuario

Las claves las escribe quien administra (mínimo 4 caracteres); el sistema no las genera al
azar. Desde «Almacenes y usuarios» se crea un usuario con su clave y se le puede poner una
clave nueva en cualquier momento.

### Si te quedas por fuera (nadie puede entrar como administrador)

1. En Railway, en el servicio, crea la variable **`CLAVE_ADMIN`** con la clave que quieras
   (o `CLAVE_JEFA` para el usuario de la jefa).
2. Railway vuelve a desplegar solo. Al arrancar, esa clave queda puesta y en los registros
   aparece `CLAVE RESTABLECIDA...`.
3. Entra con esa clave y **borra la variable** de Railway, para que no quede escrita ahí.

Sin esa variable el sistema no toca ninguna clave existente.

## Zona horaria

Todo se calcula con la hora del negocio (`America/Bogota`, configurable con la variable
`ZONA_HORARIA`), no con la del servidor. Esto importa: el servidor corre en UTC, así que sin
esto una venta hecha a las 8 de la noche quedaría registrada al día siguiente y el cierre de
caja de esa noche saldría vacío.

## Velocidad

- Las páginas se envían comprimidas (gzip): pesan ~60% menos.
- El CSS y el JavaScript se guardan en el navegador por 30 días y llevan un número de versión
  en la dirección (`estilo.css?v=...`), así que **solo se descargan una vez** y al publicar una
  versión nueva el navegador la toma sin que nadie tenga que borrar caché. Navegar entre
  pestañas pasó de 4 peticiones de red a 1.
- Los reportes mensuales filtran por rango de fechas (usan el índice de la base de datos) en
  vez de convertir cada fila a texto.

## Estructura del proyecto

```
src/
  server.js                       servidor (Express)
  lib/calculos.js                  totales, IVA y fórmulas de m²
  lib/impresion.js                 reglas de papel (media carta / carta / 80mm / 58mm)
  lib/inventario.js                cargar inventario desde Excel (con o sin costos)
  lib/reparar.js                   arreglo de precios invertidos y recálculo de facturas
  lib/arqueo.js                    conteo de billetes y monedas de la caja
  lib/rapidos.js                   botones de facturación rápida de cada sede
  lib/unificar.js                  juntar productos repetidos en el producto de verdad
  lib/historial.js                 ventas por producto entre dos fechas cualquiera
  lib/productos.js                 reconocer un producto por su nombre dentro de su almacén
  lib/kardex.js                    existencias, kardex, entradas, salidas y conteos (sin dinero)
  routes/inventario.js             pantallas del rol inventario
  lib/cajas.js                     cajas de todos los almacenes (lo que entregan)
  lib/traslados.js                 mercancía que pasa de un almacén a otro
  lib/movimiento.js                material vendido, trasladado y recibido en el día
  db/schema.sql                    estructura de la base de datos (Postgres)
  db/migrate.js                     crea/actualiza las tablas
  db/actualizar_valledupar.js       puesta a punto de los 4 almacenes (segura de repetir)
  db/seed.js                        usuarios iniciales
  routes/auth.js                    login / logout
  routes/almacen.js                 facturar, cotizar, productos, caja, impresión
  routes/jefa.js                    consolidado, reportes, costos, administración
  views/partials/factura.ejs        factura en hoja carta
  views/partials/ticket.ejs         factura en tirilla POS
  views/                            páginas (EJS)
public/css/estilo.css               estilos
public/css/ticket.css               formato del ticket/factura impresa
public/js/pos.js                    pantalla de venta
public/js/cotizar.js                pantalla de cotización
public/js/espera.js                 varias facturas abiertas a la vez
public/js/catalogo.js               productos y bodega sin recargar (buscador y edición)
public/js/arqueo.js                 contar los billetes y monedas de la caja
public/js/rapidos.js                los botones rápidos en la pantalla de venta
public/js/rapidos_editor.js         armar y ordenar esos botones
```

## Desplegar en Railway

1. Subir el código al repositorio de GitHub conectado al servicio.
2. El servicio necesita un Postgres (variable `DATABASE_URL`) y estas variables:
   `SESSION_SECRET`, `NODE_ENV=production` y, opcional, `SEED_ALMACENES`.
3. Antes de cada despliegue se ejecuta:
   `node src/db/migrate.js && node src/db/actualizar_valledupar.js && node src/db/seed.js`
   (crear tablas → poner a punto almacenes/sede → crear usuarios que falten).
   Todo es seguro de repetir: si ya se aplicó, no hace nada.

## Desarrollo local

```
npm install
cp .env.example .env      # apunta DATABASE_URL a tu Postgres local
npm run migrate
npm run seed
npm start                 # http://localhost:3000
```

## Ideas para más adelante

- Carga masiva de productos desde Excel/CSV.
- Convertirlo en producto multi-negocio con cobro de mensualidad.
- Gráficas de ventas y rentabilidad.

## Catálogo general (los mismos productos en todos los almacenes)

Menú **Catálogo** (admin y jefa). Cada almacén conserva **sus** existencias; el nombre, la unidad y el
precio salen del catálogo. Un almacén puede tener precio propio en un producto.

1. **Productos**: sube el Excel con la lista (hoja «Catálogo»: NOMBRE, UNIDAD, PRECIO VENTA, PRECIO COSTO,
   DESCUENTA INVENTARIO, OTROS NOMBRES separados por `|`, y opcional «PRECIO <almacén>»; hoja «Quitar» opcional).
   «Descargar los productos que tienen hoy los almacenes» da un punto de partida.
2. **Emparejar**: para cada nombre que tienen hoy los almacenes y no está en el catálogo, decide si es un
   producto del catálogo (queda como «otro nombre»), si es nuevo o si se quita. Hay sugerencias y se puede
   hacer también en Excel (columna ES).
3. **Activar**: simula primero. Al activar, en una transacción: se enlaza lo que coincide, se juntan los
   repetidos (sumando existencias, con ajuste en el kardex), se crea en 0 lo que falta y se quita lo marcado.
   Desde ahí los almacenes no crean ni editan productos (solo «Entró», ventas, traslados y conteos) y su Excel
   solo cambia existencias.

Mientras está en preparación nada cambia para los almacenes. Para pasar el trabajo de la copia de prueba a la
real: «Descargar el catálogo (Excel)» en la copia y subirlo en la real (lleva otros nombres, precios propios y
la hoja Quitar). Con `MODO_PRUEBA=1` se ve una franja roja en todas las pantallas.

### Categorías y variantes

- **Categorías** (Iluminación, Láminas, WPC…): columna CATEGORIA del Excel, el panel «Categorías» del catálogo,
  o marcar productos y «Mover a esa categoría». Sirven para filtrar (Catálogo, Productos del almacén, Inventario)
  y para el reporte **Por categoría** (`/jefa/categorias`, enlazado desde «Por producto»): vendido, ganancia, margen,
  unidades y mercancía a costo hoy.
- **Variantes**: PRODUCTO BASE + VARIANTE (LAMINA NACIONAL + BLANCO / MARMOL PLATA / EJECUTIVO; LED 12W RED/INC +
  MERCURY / KERNEL / TITANIO). Cada variante es un producto del catálogo con su inventario, costo y precio; su nombre
  es «base variante», así que al facturar se escribe «lamina nac» y salen todas. En la ficha de una variante se ven
  las demás y se agregan nuevas.
