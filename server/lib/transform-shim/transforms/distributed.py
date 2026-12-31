import json
import os

from pyspark.sql import DataFrame, SparkSession, functions as F, types as T

from transforms import api

api.spark_dataframe = DataFrame

KINDS = {
    "BYTE": T.ByteType,
    "SHORT": T.ShortType,
    "INTEGER": T.IntegerType,
    "LONG": T.LongType,
    "FLOAT": T.FloatType,
    "DOUBLE": T.DoubleType,
    "DECIMAL": T.DoubleType,
    "BOOLEAN": T.BooleanType,
    "DATE": T.DateType,
    "TIMESTAMP": T.TimestampType,
}


def read_frame(spark, spec):
    schema = T.StructType([
        T.StructField(field["name"], KINDS.get(field["type"].upper(), T.StringType)())
        for field in spec["fields"]
    ])
    if not spec["paths"]:
        return spark.createDataFrame([], schema)
    return spark.read.schema(schema).option("header", True).option("multiLine", True).option("escape", '"').csv(spec["paths"])


def main(config):
    master = config["master"]
    if not master.startswith(("spark://", "local-cluster[")) and master != "yarn" and not master.startswith("k8s://"):
        raise ValueError("distributed transforms require a Spark cluster master")
    api.functions = F
    api.Window = __import__("pyspark.sql.window", fromlist=["Window"]).Window
    if config["mode"] == "plan":
        api._load(config)
        item, target = api._select(config)
        with open(config["planFile"], "w", encoding="utf-8") as handle:
            json.dump({"name": item.__name__, "output": target, "inputs": [i.path for i in item.inputs.values()], "incremental": bool(item.incremental)}, handle)
        return
    spark = SparkSession.builder.master(master).appName(config["name"]).getOrCreate()
    try:
        api._load(config)
        item, target = api._select(config)
        if item.shape == "pandas":
            raise ValueError("transform_pandas is not supported in distributed Spark builds")
        frames = {ref: read_frame(spark, spec) for ref, spec in config["inputs"].items()}
        frame = item.run(frames, target)
        if not isinstance(frame, api.spark_dataframe):
            raise TypeError("distributed Spark transforms must write a Spark DataFrame")
        kinds = {kind: name for name, kind in KINDS.items() if name != "DECIMAL"}
        kinds.update({T.ArrayType: "ARRAY", T.StructType: "STRUCT", T.MapType: "MAP", T.DecimalType: "DECIMAL", T.TimestampNTZType: "TIMESTAMP"})
        fields = [{"name": field.name, "type": kinds.get(type(field.dataType), "STRING"), "nullable": field.nullable} for field in frame.schema]
        frame = frame.select(*[
            F.to_json(F.col(f"`{field['name'].replace('`', '``')}`")).alias(field["name"])
            if field["type"] in ("ARRAY", "STRUCT", "MAP") else F.col(f"`{field['name'].replace('`', '``')}`")
            for field in fields
        ])
        frame.write.option("header", True).option("escape", '"').csv(config["outFile"])
        with open(config["metaFile"], "w", encoding="utf-8") as handle:
            json.dump({"fields": fields, "mode": item.mode, "applicationId": spark.sparkContext.applicationId}, handle)
    finally:
        spark.stop()
